// @typecheck
/**
 * The full copy of a truncated step output (BFSF-435).
 *
 * What is pinned:
 *   - an output under the row cap is stored as it is, and no copy is made;
 *   - an output over it keeps a copy FIRST and only then names it on the
 *     sentinel — a sentinel never points at a copy that does not exist;
 *   - the copy is the value after the row's own clean pass (NUL stripping);
 *   - the sentinel stays a sentinel for every guard that refuses one;
 *   - above the copy limit, with copies switched off, or when the write
 *     fails, the row gets the plain sentinel it always got;
 *   - the copy round-trips through the table unchanged.
 *
 * The save is injected for the decision; the table itself runs on a real
 * Postgres (the boot ladder's schema on PGlite, testUtils/pgliteDb.js over
 * testUtils/pgliteTemplate.js ladderPglite) behind the store's db facade.
 *
 * Run: cd server && node --test stores/automationStore/runFullOutputs.test.js
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { persistableOutput, createRunFullOutputs } = require('./runFullOutputs');
// The sealing has its own test (runSeal.pg.test.js): here the copy is kept as it comes.
const CLEAR = { seal: async (/** @type {any} */ _ref, /** @type {Buffer} */ b) => b, open: async (/** @type {any} */ _ref, /** @type {Buffer} */ b) => b };
const { isTruncatedOutput, fullOutputRefOf, DEFAULT_MAX_BYTES } = require('./payloadTruncation');
const { pgliteDb } = require('../../testUtils/pgliteDb');
const { ladderPglite } = require('../../testUtils/pgliteTemplate');

const { pg, db } = pgliteDb(ladderPglite());
const facade = {
    initDB: async () => {},
    run: db.query,
    getOne: async (/** @type {string} */ sql, /** @type {unknown[]} */ params) => (await db.query(sql, params)).rows[0] || null,
};
before(() => pg.exec(`
    INSERT INTO automations (id, user_id, title, definition_json) VALUES ('a1', 'u1', 'A', '{}');
    INSERT INTO automation_runs (id, automation_id, version, user_id, trigger_kind, mode, status)
        VALUES ('run-1', 'a1', 1, 'u1', 'manual', 'live', 'success');
`));
after(() => pg.close());

const REF = { runId: 'run-1', stepId: 'http1', attempts: 1 };
const big = () => ({ status: 200, data: { items: Array.from({ length: 4000 }, (_, i) => ({ id: i, text: 'x'.repeat(80) })) } });

function recordingSave() {
    const calls = [];
    const save = async (args) => { calls.push(args); };
    return { calls, save };
}

test('an output under the cap is stored as it is, and no copy is made', async () => {
    const { calls, save } = recordingSave();
    const value = { rows: [1, 2, 3] };
    assert.equal(await persistableOutput({ value, ref: REF, save }), value);
    assert.equal(calls.length, 0);
});

test('an output over the cap keeps its copy and the sentinel names it', async () => {
    const { calls, save } = recordingSave();
    const value = big();
    const out = await persistableOutput({ value, ref: REF, save, maxBytes: 8 * 1024 * 1024 });

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].value, value, 'the copy is the whole output');
    assert.ok(calls[0].originalBytes > DEFAULT_MAX_BYTES);
    assert.equal(isTruncatedOutput(out), true, 'the row still holds a sentinel, not data');
    assert.deepEqual(fullOutputRefOf(out), REF);
});

test('the copy is taken after the row\'s own clean pass', async () => {
    const { calls, save } = recordingSave();
    const clean = (v) => ({ ...v, cleaned: true });
    await persistableOutput({ value: big(), ref: REF, save, clean });
    assert.equal(calls[0].value.cleaned, true);
});

test('a later attempt\'s copy is keyed to that attempt', async () => {
    const { calls, save } = recordingSave();
    const out = await persistableOutput({ value: big(), ref: { ...REF, attempts: 3 }, save });
    assert.equal(calls[0].attempts, 3);
    assert.equal(fullOutputRefOf(out).attempts, 3);
});

test('above the copy limit, or with copies off, the row gets the plain sentinel', async () => {
    for (const maxBytes of [DEFAULT_MAX_BYTES + 1, 0]) {
        const { calls, save } = recordingSave();
        const out = await persistableOutput({ value: big(), ref: REF, save, maxBytes });
        assert.equal(calls.length, 0, `maxBytes=${maxBytes}: nothing kept`);
        assert.equal(isTruncatedOutput(out), true);
        assert.equal(fullOutputRefOf(out), null, 'no ref to a copy that does not exist');
    }
});

test('a failed write costs the copy, never the step row', async () => {
    const save = async () => { throw new Error('disk full'); };
    const out = await persistableOutput({ value: big(), ref: REF, save });
    assert.equal(isTruncatedOutput(out), true);
    assert.equal(fullOutputRefOf(out), null);
});

// ── The table, on PGlite ─────────────────────────────────────────────────

test('a kept copy round-trips unchanged, and is stored compressed', async () => {
    const store = createRunFullOutputs(facade, CLEAR);
    const value = big();
    const serialized = Buffer.byteLength(JSON.stringify(value));
    await store.saveRunFullOutput({ ...REF, value, originalBytes: serialized });

    const stored = (await pg.query(`SELECT output_gz, original_bytes FROM automation_run_full_outputs WHERE run_id = 'run-1' AND step_id = 'http1'`)).rows[0];
    stored.output_gz = Buffer.from(stored.output_gz);
    assert.ok(Buffer.isBuffer(stored.output_gz));
    assert.ok(stored.output_gz.length < serialized / 4, `gzip keeps it small (${stored.output_gz.length} of ${serialized} bytes)`);
    assert.equal(stored.original_bytes, serialized);
    assert.deepEqual(await store.getRunFullOutput(REF.runId, REF.stepId, REF.attempts), value);
});

test('no copy reads as null — for another attempt, another step, or no ids at all', async () => {
    const store = createRunFullOutputs(facade, CLEAR);
    await store.saveRunFullOutput({ ...REF, value: big(), originalBytes: 1 });
    assert.equal(await store.getRunFullOutput(REF.runId, REF.stepId, 2), null);
    assert.equal(await store.getRunFullOutput(REF.runId, 'other'), null);
    assert.equal(await store.getRunFullOutput('', REF.stepId), null);
});

test('a re-recorded attempt replaces its copy', async () => {
    const store = createRunFullOutputs(facade, CLEAR);
    await store.saveRunFullOutput({ runId: 'run-1', stepId: 'again', attempts: 1, value: { v: 1 }, originalBytes: 1 });
    await store.saveRunFullOutput({ runId: 'run-1', stepId: 'again', attempts: 1, value: { v: 2 }, originalBytes: 2 });
    assert.deepEqual(await store.getRunFullOutput('run-1', 'again', 1), { v: 2 });
    const { rows } = await pg.query(`SELECT original_bytes FROM automation_run_full_outputs WHERE step_id = 'again'`);
    assert.deepEqual(rows.map(r => r.original_bytes), [2]);
});
