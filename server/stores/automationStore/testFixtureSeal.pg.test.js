// @typecheck
/**
 * The input a test fixture captured from a run (automation_test_fixtures.input_json) is sealed under the run's scope
 * (./runSeal.mts), on a real Postgres (PGlite) with the real stores and scope keys: it is never in the table in clear,
 * the test runner's reader gets it back, and the boot conversion seals a fixture written before.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/automationStore/testFixtureSeal.pg.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';
process.env.MASTER_ENCRYPTION_KEY = 'fixture-seal-test-master-key-0123456789abcd';

const { test, before, after } = require('node:test');
const assert = require('node:assert');
require('../../boot/lateBoundPorts');
const { usePglitePool } = require('../../testUtils/pglitePool');

const { pg, close } = usePglitePool();
const userStore = require('../userStore');
const store = require('../automationStore');
const testing = require('../automationTestingStore');

const SECRET = 'customer-iban-NL91ABNA0417164300';
/** @type {string} */ let automationId;
/** @type {string} */ let runId;

before(async () => {
    await userStore.initDB();
    await userStore.createOrganization({ id: 'org-t', name: 'org-t' }, { autoGrantTrial: false });
    await userStore.createUser({ id: 'tess', username: 'tess', email: 'tess@tests.test', passwordHash: 'x', role: 'user', organizationId: 'org-t', groups: [] });
    await pg.query(`UPDATE organizations SET encryption_tier = 'managed' WHERE id = 'org-t'`);
    await require('../scopeKeyStore.mts').initDB();
    await testing.initDB();
    const automation = await store.createAutomation({ userId: 'tess', organizationId: 'org-t', title: 'T', definition: { nodes: [], edges: [] }, triggerType: 'manual' });
    automationId = automation.id;
    runId = (await store.createRun({ automationId, version: 1, userId: 'tess', triggerKind: 'manual' })).id;
}, { timeout: 120_000 });
after(close);

test('a fixture is sealed in its table and the test runner reads it back', async () => {
    const fx = await testing.createFixture({ automationId, runId, stepId: 's1', input: { iban: SECRET } });
    const raw = (await pg.query('SELECT input_json::text AS j FROM automation_test_fixtures WHERE id = $1', [fx.id])).rows[0];
    assert.match(raw.j, /^"e2\.ud:tess:/);
    assert.ok(!raw.j.includes(SECRET));
    const c = await testing.createTestCase({ automationId, stepId: 's1', name: 'c', inputKind: 'run', fixtureId: fx.id, expect: 'success', assertions: [] });
    const got = await testing.getTestCaseInput(automationId, c.id);
    assert.deepStrictEqual(got && 'values' in got ? got.values : null, { iban: SECRET });
});

test('the boot conversion seals a fixture written in clear, and it still reads', async () => {
    await pg.query(`INSERT INTO automation_test_fixtures (id, automation_id, run_id, step_id, input_json) VALUES ('tfx_old', $1, $2, 's2', $3)`, [automationId, runId, JSON.stringify({ iban: SECRET })]);
    const { up } = require('../../migrations/automation-run-seal-2026-12');
    const out = await up({ report: async () => {} });
    assert.ok(out.converted >= 1);
    const raw = (await pg.query(`SELECT input_json::text AS j FROM automation_test_fixtures WHERE id = 'tfx_old'`)).rows[0];
    assert.ok(!raw.j.includes(SECRET));
    const c = await testing.createTestCase({ automationId, stepId: 's2', name: 'old', inputKind: 'run', fixtureId: 'tfx_old', expect: 'success', assertions: [] });
    const got = await testing.getTestCaseInput(automationId, c.id);
    assert.deepStrictEqual(got && 'values' in got ? got.values : null, { iban: SECRET });
});
