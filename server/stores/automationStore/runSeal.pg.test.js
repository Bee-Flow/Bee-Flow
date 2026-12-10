// @typecheck
/**
 * An automation run's step records are sealed under its owner's key (./runSeal.mts), on a real Postgres (PGlite) with
 * the real store, policy and scope keys: the input and output of a step, and the full copy of a large output, are
 * never in the table in clear, and the store's readers hand them back as they were. A row from before (in clear)
 * still reads.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/automationStore/runSeal.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'run-seal-test-master-key-0123456789abcdef-xyz';
delete process.env.RUSTFS_ENDPOINT;
process.env.STORAGE_LOCAL_ROOT = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'run-seal-'));

const { test, before, after } = require('node:test');
const assert = require('node:assert');
require('../../boot/lateBoundPorts'); // installs the codec of sealed storage objects
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../userStore');
const store = require('../automationStore');
const { getRunFullOutput, createRunFullOutputs } = require('./runFullOutputs');

const SECRET = 'invoice-of-acme-4711';
/** @type {string} */ let runId;

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-r', name: 'org-r' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'rita', username: 'rita', email: 'rita@runs.test', passwordHash: 'x', role: 'user', organizationId: 'org-r', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-r'`);
    await require('../scopeKeyStore.mts').initDB();
    const automation = await store.createAutomation({ userId: 'rita', organizationId: 'org-r', title: 'A', definition: { nodes: [], edges: [] }, triggerType: 'manual' });
    const run = await store.createRun({ automationId: automation.id, version: 1, userId: 'rita', triggerKind: 'manual' });
    runId = run.id;
}, { timeout: 120_000 });
after(close);

test('a step\'s input and output are never stored in clear, and read back as they were', async () => {
    await store.recordRunStep({ runId, stepId: 's1', stepType: 'set', status: 'success', input: { q: SECRET }, output: { answer: SECRET, n: 2 } });
    const raw = (await pg.query('SELECT input_json::text AS i, output_json::text AS o FROM automation_run_steps WHERE run_id = $1', [runId])).rows[0];
    assert.match(raw.i, /^"e2\.ud:rita:/);
    assert.match(raw.o, /^"e2\.ud:rita:/);
    assert.ok(!raw.i.includes(SECRET) && !raw.o.includes(SECRET));
    const [step] = await store.getRunSteps(runId);
    assert.deepStrictEqual(step.input, { q: SECRET });
    assert.deepStrictEqual(step.output, { answer: SECRET, n: 2 });
});

test('a row written in clear before still reads', async () => {
    await pg.query(`INSERT INTO automation_run_steps (run_id, step_id, step_type, attempts, status, input_json, output_json) VALUES ($1, 'old', 'set', 1, 'success', '{"a":1}', '"plain"')`, [runId]);
    const old = (await store.getRunSteps(runId)).find((s) => s.stepId === 'old');
    assert.deepStrictEqual(old?.input, { a: 1 });
    assert.strictEqual(old?.output, 'plain');
});

test('the full copy of a large output is sealed too', async () => {
    const { saveRunFullOutput } = createRunFullOutputs();
    await saveRunFullOutput({ runId, stepId: 's1', attempts: 1, value: { big: SECRET }, originalBytes: 10 });
    const raw = (await pg.query('SELECT output_gz FROM automation_run_full_outputs WHERE run_id = $1', [runId])).rows[0];
    assert.strictEqual(Buffer.from(raw.output_gz).subarray(0, 4).toString('ascii'), 'BFE2');
    assert.deepStrictEqual(await getRunFullOutput(runId, 's1', 1), { big: SECRET });
});

test('a file a run produced is sealed in storage, and every reader gets the document back', async () => {
    const storage = require('../storageStore');
    await storage.init();
    const doc = Buffer.from(`%PDF-1.7 ${SECRET} `.repeat(40));
    const key = storage.buildAutomationFileKey('rita', 'auto-1', 'abc');
    await store.uploadGeneratedFile(runId, key, doc, 'application/pdf');

    /** @param {import('node:stream').Readable} s */
    const read = async (s) => { const parts = []; for await (const c of s) parts.push(c); return Buffer.concat(parts); };
    const inStore = await read((await storage.streamStoredFile(key)).stream);
    assert.strictEqual(inStore.subarray(0, 4).toString('ascii'), 'BFE2');
    assert.ok(!inStore.includes(Buffer.from(SECRET)));
    const whole = await storage.streamFile(key);
    assert.deepStrictEqual(await read(whole.stream), doc);
    assert.strictEqual(whole.contentLength, doc.length);
    assert.strictEqual((await storage.headFile(key)).contentLength, doc.length);

    const part = await storage.streamFile(key, { range: { start: 9, end: 9 + SECRET.length - 1 } });
    assert.strictEqual((await read(part.stream)).toString(), SECRET);
    assert.strictEqual(part.contentRange, `bytes 9-${8 + SECRET.length}/${doc.length}`);
});

test('the boot conversion seals the run history written in clear, and it still reads', async () => {
    const zlib = require('node:zlib');
    await pg.query(`INSERT INTO automation_run_steps (run_id, step_id, step_type, attempts, status, input_json, output_json) VALUES ($1, 'legacy', 'set', 1, 'success', $2, 'null')`, [runId, JSON.stringify({ q: SECRET })]);
    await pg.query(`INSERT INTO automation_run_full_outputs (run_id, step_id, attempts, output_gz, original_bytes) VALUES ($1, 'legacy', 1, $2, 10)`, [runId, zlib.gzipSync(JSON.stringify({ big: SECRET }))]);
    const { up } = require('../../migrations/automation-run-seal-2026-12');
    /** @type {number[]} */ const reported = [];
    const out = await up({ report: async (/** @type {number} */ n) => { reported.push(n); } });
    assert.ok(out.converted >= 2, `converted ${out.converted}`);
    assert.deepStrictEqual(reported, [0]);
    const raw = (await pg.query(`SELECT input_json::text AS i, output_json::text AS o FROM automation_run_steps WHERE run_id = $1 AND step_id IN ('legacy', 'old')`, [runId])).rows;
    for (const r of raw) assert.ok(!String(r.i).includes(SECRET) && !String(r.i).includes('"a"'), r.i);
    const full = (await pg.query(`SELECT output_gz FROM automation_run_full_outputs WHERE run_id = $1 AND step_id = 'legacy'`, [runId])).rows[0];
    assert.strictEqual(Buffer.from(full.output_gz).subarray(0, 4).toString('ascii'), 'BFE2');
    const legacy = (await store.getRunSteps(runId)).find((s) => s.stepId === 'legacy');
    assert.deepStrictEqual(legacy?.input, { q: SECRET });
    assert.deepStrictEqual(await getRunFullOutput(runId, 'legacy', 1), { big: SECRET });
    assert.strictEqual((await up({ report: async () => {} })).converted, 0, 'a rerun has nothing left');
});
