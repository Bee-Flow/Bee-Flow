// @typecheck
/**
 * Regression test: updating an automation's definition keeps the
 * builder-session snapshot's `draft` in lock-step with the row.
 *
 * Run: node stores/automationStore.builderSessionSync.test.js
 *
 * Without this sync, visual edits (drag / layer ops / inspector saves) update
 * automations.definition_json but NOT automations.builder_session.draft — so
 * the client rehydrates the stale snapshot draft on refresh and the user's
 * changes appear to vanish even though the row was saved.
 *
 * Requires a Postgres via CORE_DATABASE_URL. Skips with exit 0 when Postgres
 * is unreachable so CI on DB-less machines doesn't false-fail.
 */

const assert = require('assert');
const crypto = require('crypto');
const { postgresSkipReason } = require('../testUtils/requirePostgres');

(async () => {
    let store;
    try {
        store = require('./automationStore');
        await store.initDB();
    } catch (e) {
        console.warn(`[builderSessionSync.test] ${postgresSkipReason('builderSessionSync.test', e)}`);
        process.exit(0);
    }
    const { pool } = require('../db');

    async function withRow(builderSession, fn) {
        const id = crypto.randomUUID();
        const userId = `tu_${crypto.randomBytes(4).toString('hex')}`;
        await pool.query(
            `INSERT INTO automations
                (id, user_id, title, definition_json, builder_session, version,
                 is_active, is_draft, needs_first_run_confirm, trigger_type,
                 schedule_cron, schedule_tz, last_status, attempts)
             VALUES ($1, $2, 'bs-sync-test', '{}'::jsonb, $3, 1,
                     FALSE, TRUE, FALSE, 'manual',
                     NULL, 'UTC', NULL, 0)`,
            [id, userId, builderSession ? JSON.stringify(builderSession) : null],
        );
        try { await fn({ id, userId }); }
        finally { await pool.query('DELETE FROM automations WHERE id = $1', [id]).catch(() => {}); }
    }

    // ── 1: a definition PUT refreshes snapshot.draft, preserving the rest ──
    await withRow(
        { draft: { trigger: { kind: 'manual' }, steps: [], edges: [] }, conversation: [{ role: 'user', content: 'hi' }], version: 3 },
        async ({ id, userId }) => {
            const newDef = {
                trigger: { id: 'trg', kind: 'manual' },
                steps: [{ id: 's1', type: 'code', code: 'return 1;' }],
                edges: [],
                layers: { l1: { title: 'L', description: 'does a thing' } },
            };
            await store.updateAutomation(id, { definition: newDef }, userId);
            const snap = await store.getBuilderSession(id, userId);
            assert.deepStrictEqual(snap.draft, newDef, 'builder_session.draft tracks the new definition');
            assert.deepStrictEqual(snap.conversation, [{ role: 'user', content: 'hi' }], 'conversation is preserved');
            assert.strictEqual(snap.version, 3, 'snapshot version is untouched by a definition PUT');
        },
    );

    // ── 2: a NULL snapshot stays NULL (we never fabricate one) ─────────────
    await withRow(null, async ({ id, userId }) => {
        await store.updateAutomation(id, { definition: { trigger: { kind: 'manual' }, steps: [], edges: [] } }, userId);
        const snap = await store.getBuilderSession(id, userId);
        assert.strictEqual(snap, null, 'no snapshot is created when none existed');
    });

    // ── 3: a non-definition update leaves snapshot.draft alone ─────────────
    await withRow({ draft: { keep: true }, version: 1 }, async ({ id, userId }) => {
        await store.updateAutomation(id, { title: 'Renamed' }, userId);
        const snap = await store.getBuilderSession(id, userId);
        assert.deepStrictEqual(snap.draft, { keep: true }, 'a title-only update does not touch the snapshot draft');
    });

    // Eight tabs opened on the same row. Only the first write can win,
    // including where the public version does not move (renames, layout).
    const { draftRevision } = require('../shared/automation/draftRevision');
    await withRow(null, async ({ id, userId }) => {
        const original = { trigger: { kind: 'manual', id: 'm' }, steps: [], edges: [] };
        const before = await store.updateAutomation(id, { definition: original }, userId);
        const expectedRevision = draftRevision(before);
        await pool.query(`UPDATE automations SET last_status = 'success', updated_at = NOW() WHERE id = $1`, [id]);
        const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) =>
            store.updateAutomation(id, { definition: {
                ...original, trigger: { ...original.trigger, position: { x: 100 + i, y: 120 } },
            } }, userId, { expectedRevision })));
        const writes = results.filter(r => r.status === 'fulfilled');
        assert.equal(writes.length, 1);
        for (const result of results) {
            if (result.status !== 'rejected') continue;
            assert.equal(result.reason.code, 'automation_changed');
            assert.equal(result.reason.status, 409);
        }
        const current = await store.getAutomation(id);
        assert.equal(current.version, before.version);
        assert.notEqual(draftRevision(current), expectedRevision);
        const currentRevision = draftRevision(current);
        await store.setBuilderSession(id, userId, { draft: original, conversation: [] }, { expectedVersion: 0 });
        const saved = await store.getBuilderSession(id, userId);
        assert.deepStrictEqual(saved.draft, current.definition, 'finishing an old chat cannot put the old layout back');
        const late = await store.setBuilderSession(id, userId, { draft: original }, { expectedVersion: 0 });
        assert.ok(!late.ok && late.conflict);
        await store.updateAutomation(id, { title: 'Edited' }, userId, { expectedRevision: currentRevision });
        await assert.rejects(store.updateAutomation(id, { title: 'Old tab' }, userId, { expectedRevision: currentRevision }),
            { code: 'automation_changed' });
        const renamed = await store.getAutomation(id);
        assert.equal(renamed.title, 'Edited');
        await pool.query('UPDATE automations SET deleted_at = NOW() WHERE id = $1', [id]);
        await assert.rejects(store.updateAutomation(id, { definition: original }, userId, { expectedRevision: draftRevision(renamed) }),
            { code: 'automation_changed' });
    });

    await withRow(null, async ({ id, userId }) => {
        const before = await store.getAutomation(id);
        const { version: expectedVersion } = before;
        const expectedRevision = draftRevision(before);
        const results = await Promise.allSettled(Array.from({ length: 5 }, () =>
            store.publishWorkingCopy(id, { expectedVersion, expectedRevision, columns: { isActive: true } })));
        assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
        for (const r of results) if (r.status === 'rejected') assert.equal(r.reason.code, 'automation_changed');
        const live = await store.getAutomation(id);
        assert.equal(live.isActive, true);
        assert.equal(live.liveVersion, expectedVersion);
        const saved = await store.updateAutomation(id, { title: 'Reviewed' }, userId, { expectedRevision: draftRevision(live) });
        assert.equal(saved.version, expectedVersion);
        await assert.rejects(store.publishWorkingCopy(id, { expectedVersion, expectedRevision: draftRevision(live) }),
            { code: 'automation_changed' });
    });

    await withRow(null, async ({ id, userId }) => {
        const { unfinishedTestStatuses } = require('../automation/readiness');
        const last = () => store.getLastTestForAutomation(id, unfinishedTestStatuses);
        const start = async opts => (await store.createRun({ automationId: id, userId, triggerKind: 'dry_run', mode: 'dry_run', version: 1, ...opts })).id;
        const status = (rid, state) => pool.query('UPDATE automation_runs SET status = $2, finished_at = NOW() WHERE id = $1', [rid, state]);
        const root = await start({ triggerPayload: { mustStayPrivate: true } });
        await status(root, 'awaiting_form');
        assert.equal(await last(), null);
        const child = await start({ rootRunId: root, parentRunId: root });
        await status(root, 'success');
        assert.equal(await last(), null, 'a successful handoff is not a successful test');
        await status(child, 'error');
        await status(await start({ mode: 'live', isTest: true, triggerKind: 'manual_step' }), 'success');
        await status(await start({ runProfile: { stopAfterStepId: 's1' } }), 'success');
        await pool.query(`INSERT INTO automation_runs
            (id, automation_id, version, user_id, trigger_kind, mode, status, started_at)
            SELECT gen_random_uuid(), $1, 1, $2, 'schedule', 'live', 'success', NOW() FROM generate_series(1,105)`, [id, userId]);
        const result = await last();
        assert.equal(result.id, root);
        assert.equal(result.status, 'error');
        assert.equal(result.version, 1);
        assert.equal('triggerPayload' in result, false);
        assert.equal('summary' in result, false);
        const rows = await store.getAutomationsForUser(userId, { library: true });
        const latest = rows.find(a => a.id === id).draftTest;
        assert.deepEqual(latest, { id: root, status: 'error', mode: 'dry_run', version: 1, startedAt: latest.startedAt });
        assert.equal(new Date(latest.startedAt).getTime(), new Date(result.startedAt).getTime());
        await store.updateRun(child, { status: 'success', outcome: { code: 'partial', params: { step: 'private' } } });
        assert.equal((await last()).status, 'partial');
        const reviewed = (await store.getAutomationsForUser(userId, { library: true })).find(a => a.id === id).draftTest;
        assert.deepEqual(reviewed, { ...latest, status: 'partial' });
    });

    console.log('automationStore.builderSessionSync.test.js: all tests passed');
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
