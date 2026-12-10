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

const { test, before, after } = require('node:test');
const assert = require('node:assert');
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
