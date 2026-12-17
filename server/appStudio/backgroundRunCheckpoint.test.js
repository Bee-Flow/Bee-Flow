'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { backgroundRunHarness } = require('../testUtils/backgroundRunHarness.testkit');
const BG = require('./backgroundRun.mts');
const { setShuttingDown } = require('./backgroundRunJob.mts');

const { s, store, pg, deps, input, startAndSettle } = backgroundRunHarness({ before, after, beforeEach });
const literal = (value) => ({ kind: 'static', value });
const expr = (value) => ({ kind: 'formula', expr: value });
const create = (tableId) => ({ kind: 'create_record', tableId, values: {} });
const recoverable = (steps) => ({ kind: 'sequence', background: true, recoverable: true, lockKey: expr('form.id'), steps });
const resume = (row, over = {}) => BG.resumeBackgroundRun(row.id, { by: 'checkpoint', userId: 'viewer1', appId: 'app_1', ...over }, deps());
const items = (n) => Array.from({ length: n }, (_, i) => ({ id: 'item-' + (i + 1), updated_at: 'revision-1' }));

test('one batch, 12 files, one model call, 70 labels: budget wait, restart after file 11, reconnect and duplicate start', async () => {
    const action = recoverable([
        { ...create('batch'), resultVar: 'batch' },
        { kind: 'ai_generate', prompt: 'Classify the sample files', resultVar: 'files' },
        { kind: 'loop', source: expr('vars.files'), maxIterations: 12, steps: [create('files')] },
        create('link'),
        { kind: 'loop', source: literal(items(70)), maxIterations: 70, steps: [
            { kind: 'update_record', tableId: 'labels', recordId: expr('item.id'), values: {} },
        ] },
    ]);
    const files = [];
    await pg.exec(`CREATE TABLE labels AS SELECT 'item-'||id AS id, 'revision-1' AS rev, NULL::text AS name
        FROM generate_series(1,70) AS id`);
    let checks = 0;
    s.budgets = (kind) => kind === 'create_record' ? [{
        name: 'write_rate', daily: false,
        limiter: { take: async () => (++checks === 11 ? { ok: false, retryAfterSecs: 45 } : { ok: true }) },
    }] : [];
    s.execute = async (_app, _model, step, ctx) => {
        if (step.kind === 'ai_generate') return { ok: true, result: items(12) };
        if (step.tableId === 'files') {
            files.push(ctx.item.id);
            if (files.length === 11) setShuttingDown(true);
        }
        if (step.tableId === 'labels') {
            assert.deepEqual(step.expectedUpdatedAt, literal('revision-1'));
            await pg.query("UPDATE labels SET name = 'automatic' WHERE id = $1 AND rev = $2", [ctx.item.id, step.expectedUpdatedAt.value]);
        }
        return { ok: true, result: { id: 'created-' + step.tableId } };
    };
    const [first, second] = await Promise.all([BG.startBackgroundRun(input(action), deps()), BG.startBackgroundRun(input(action), deps())]);
    assert.ok(first.ok && second.ok);
    assert.equal(first.jobId, second.jobId);
    await BG._settled(first.jobId);
    assert.deepEqual(files, items(11).map(({ id }) => id));
    assert.equal(s.sleeps.reduce((a, b) => a + b, 0), 45_000);
    const row = await store.getRunById(first.jobId);
    assert.equal(row.status, 'paused');
    assert.equal(row.waitKind, 'checkpoint');
    assert.ok(!JSON.stringify(BG.toJobView(row)).includes('item-11'));
    await pg.query("UPDATE labels SET name = 'manual', rev = 'revision-2' WHERE id = 'item-3'");
    BG._resetForTests();
    assert.equal((await resume(row, { userId: 'owner' })).status, 404);
    assert.equal((await resume(row, { appId: 'elsewhere' })).status, 404);
    const responses = await Promise.all([resume(row), resume(row)]);
    assert.equal(responses.filter((r) => r.ok).length, 1);
    await BG._settled(row.id);
    const done = await store.getRunById(row.id);
    assert.equal(done.status, 'success', done.error);
    assert.equal(done.vars.batch.id, 'created-batch');
    assert.equal(done.vars.files.length, 12);
    assert.equal(done.resumeSeq, 1);
    assert.equal(done.stepCount, 85);
    assert.equal((await BG.startBackgroundRun(input(action), deps())).jobId, done.id, 'lost final reply');
    assert.equal(s.executed.filter(({ step }) => step.kind === 'ai_generate').length, 1);
    assert.equal(s.executed.filter(({ step }) => step.tableId === 'link').length, 1);
    assert.equal(s.executed.filter(({ step }) => step.tableId === 'batch').length, 1);
    assert.equal(s.executed.filter(({ step }) => step.tableId === 'labels').length, 70);
    assert.deepEqual(files, items(12).map(({ id }) => id));
    const labels = (await pg.query('SELECT * FROM labels')).rows;
    assert.equal(labels.filter((v) => v.name === 'automatic').length, 69);
    assert.equal(labels.find((v) => v.id === 'item-3').name, 'manual');
    const stored = await pg.query('SELECT paused_state FROM studio_app_action_runs WHERE id = $1', [row.id]);
    assert.equal(stored.rows[0].paused_state, null);
});

test('a write whose reply never arrives holds its key for review, even on a stale worker and a new start', async () => {
    const action = recoverable([{ ...create('item'), retry: { attempts: 3 } }, create('next')]);
    s.execute = async () => { throw new Error('private-provider-reply'); };
    const row = await startAndSettle(action);
    assert.equal(row.status, 'paused');
    assert.equal(row.waitKind, 'checkpoint_review');
    assert.ok(!JSON.stringify(row).includes('private-provider-reply'));
    assert.equal((await resume(row)).code, 'wait_mismatch');
    assert.equal((await BG.startBackgroundRun(input(action), deps())).jobId, row.id);
    const secondUser = await BG.startBackgroundRun(input(action, { viewer: { id: 'viewer2' } }), deps());
    assert.equal(secondUser.code, 'action_locked');
    assert.equal(secondUser.jobId, undefined);
    assert.equal(s.executed.length, 1);
    assert.equal(await BG.cancelBackgroundRun(row.appId, row.id, deps()), 'cancelled');
    assert.equal((await BG.startBackgroundRun(input(action), deps())).jobId, row.id, 'same operation cannot inadvertently start over');
});

test('an acknowledged receipt survives a worker losing its connection, and fences old writes after reclaim', async () => {
    const action = recoverable([{ ...create('source'), resultVar: 'source' }, create('output')]);
    let lost = false;
    const d = deps({ store: () => ({ ...store, checkpoint: async (id, seq, state) => {
        const saved = await store.checkpoint(id, seq, state);
        if (!lost && state.checkpoint === 'saved') {
            lost = true;
            await pg.query("UPDATE studio_app_action_runs SET last_activity_at = NOW() - interval '1 hour' WHERE id = $1", [id]);
            assert.equal(await store.markStaleInterrupted(90_000), 1);
            throw new Error('acknowledgement lost');
        }
        return saved;
    } }) });
    const row = await startAndSettle(action, {}, d);
    assert.equal(row.waitKind, 'checkpoint');
    const { promise, resolve } = Promise.withResolvers();
    s.execute = async () => { await promise; return { ok: true, result: null }; };
    assert.ok((await resume(row)).ok);
    assert.equal(await store.checkpoint(row.id, 0, { checkpoint: 'pending' }), false);
    assert.equal(await store.finishRun(row.id, { status: 'error', resumeSeq: 0 }), false);
    resolve();
    await BG._settled(row.id);
    assert.equal((await store.getRunById(row.id)).status, 'success');
    assert.deepEqual(s.executed.map(({ step }) => step.tableId), ['source', 'output']);
});

test('an unresolved key, parallel branches and an oversized snapshot never reach the executor', async () => {
    const action = recoverable([create('source')]);
    const noKey = await BG.startBackgroundRun(input(action, { scope: {} }), deps());
    assert.equal(noKey.code, 'checkpoint_key');
    const parallel = await BG.startBackgroundRun(input(recoverable([{ kind: 'parallel' }])), deps());
    assert.equal(parallel.code, 'background_not_runnable');
    s.limits.pauseStateMaxBytes = 10;
    const row = await startAndSettle(action);
    assert.equal(row.errorCode, 'pause_state_too_large');
    assert.equal(s.executed.length, 0);
});

test('the pause policy expires recovery state and never replays an old receipt', async () => {
    s.execute = async () => { setShuttingDown(true); return { ok: true, result: 1 }; };
    s.limits.maxPauseMs = 30_000;
    const row = await startAndSettle(recoverable([create('item'), create('after')]));
    BG._resetForTests();
    await pg.query("UPDATE studio_app_action_runs SET paused_at = NOW() - interval '1 minute' WHERE id = $1", [row.id]);
    assert.equal((await resume(row)).status, 404);
    const out = await store.pruneRuns({ resultTtlHours: 0, retentionDays: 0 });
    assert.equal(out.expired, 1);
    assert.equal(await store.pausedStateOf(row.id, 0), null);
    assert.equal(s.executed.length, 1);
});

test('a large source list and acknowledged result survive a restart within the original row budget', async () => {
    const source = items(100).map((item) => ({ ...item, text: 'sample 💡 '.repeat(300) }));
    const first = recoverable([{ kind: 'ai_generate', prompt: 'Summarize', resultVar: 'summary' }, create('next')]);
    s.execute = async () => {
        setShuttingDown(true);
        return { ok: true, result: { count: source.length, text: 'a'.repeat(30_000) } };
    };
    const row = await startAndSettle(first, { scope: { formValues: { id: 'group' }, vars: { source } } });
    assert.equal(row.waitKind, 'checkpoint');
    const state = await store.pausedStateOf(row.id, 0);
    assert.equal(state.v, 2);
    assert.equal(state.checkpoint, 'saved');
    assert.equal(state.recoveryMaxMs, s.limits.maxPauseMs);
    assert.ok(state.bytes > s.limits.pauseStateMaxBytes);
    assert.ok(Buffer.byteLength(JSON.stringify(state)) <= s.limits.pauseStateMaxBytes);
    assert.equal(JSON.stringify(BG.toJobView(row)).includes(state.gzip), false);
    BG._resetForTests();
    s.execute = async (_app, _model, step, ctx) => {
        assert.equal(step.tableId, 'next');
        assert.deepEqual(ctx.vars.source, source);
        assert.equal(ctx.vars.summary.text.length, 30_000);
        return { ok: true, result: 1 };
    };
    assert.ok((await resume(row)).ok);
    await BG._settled(row.id);
    assert.equal((await store.getRunById(row.id)).status, 'success');
    assert.equal(s.executed.length, 2);
    const stored = await pg.query('SELECT paused_state FROM studio_app_action_runs WHERE id = $1', [row.id]);
    assert.equal(stored.rows[0].paused_state, null);
});

test('a corrupt packed receipt cannot replay the step or dispatch the next one', async () => {
    s.execute = async () => { setShuttingDown(true); return { ok: true, result: 'private'.repeat(50_000) }; };
    const row = await startAndSettle(recoverable([create('first'), create('after')]));
    assert.equal(row.waitKind, 'checkpoint');
    BG._resetForTests();
    await pg.query("UPDATE studio_app_action_runs SET paused_state = jsonb_set(paused_state, '{bytes}', '12') WHERE id = $1", [row.id]);
    assert.equal((await resume(row)).code, 'resume_refused');
    assert.equal((await store.getRunById(row.id)).errorCode, 'resume_lost');
    assert.equal(s.executed.length, 1);
});

test('the expansion ceiling refuses excessive input before work and leaves excessive replies for review', async () => {
    const large = 'a'.repeat(4 * 1024 * 1024);
    const action = recoverable([create('first'), create('next')]);
    const refused = await startAndSettle(action, { scope: { formValues: { id: 'large' }, vars: { large } } });
    assert.equal(refused.errorCode, 'pause_state_too_large');
    assert.equal(s.executed.length, 0);
    s.execute = async () => ({ ok: true, result: large });
    const row = await startAndSettle(action);
    assert.equal(row.waitKind, 'checkpoint_review');
    assert.equal((await resume(row)).code, 'wait_mismatch');
    assert.equal(s.executed.length, 1);
});
