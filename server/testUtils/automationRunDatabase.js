// @typecheck strict
'use strict';

// Exercise the real runner with its own migrations and Postgres history.
// Identity and outbound integrations stay isolated by the runner test kit.
const { before, after } = require('node:test');
const assert = require('node:assert/strict');

function automationRunDatabase() {
    const recorder = require('./routeHarness').recordDb();
    const runs = require('../stores/automationStore/runs');
    const { installRunnerStoreStubs } = require('../core/automationRunner.testkit');
    const { storeStub } = installRunnerStoreStubs();
    Object.assign(storeStub, runs, require('../stores/automationStore/durableWaits'), {
        getAutomation: require('../stores/automationStore/automations').getAutomation,
        listLiveRunTableIdsForRuns: async () => [],
    });
    const runner = require('../core/automationRunner');
    const { validateDefinition } = require('../automation/validate');

    /** @type {ReturnType<typeof import('./pglitePool').usePglitePool>} */
    let db;
    before(async () => {
        await recorder.settle();
        db = require('./pglitePool').usePglitePool();
        await db.pg.exec('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, "organizationId" TEXT)');
        await require('../stores/automationStore/core').initDB();
    });
    after(async () => db?.close());

    /** @param {string} id @param {Record<string, unknown>[]} steps @param {Record<string, unknown>[]} edges @param {Record<string, unknown>} [extra] */
    async function create(id, steps, edges, extra = {}) {
        const definition = { trigger: { id: 't', type: 'trigger', kind: 'manual' }, steps, edges, ...extra };
        assert.deepEqual(validateDefinition(definition).errors, []);
        await db.pg.query(
            "INSERT INTO automations (id,user_id,title,definition_json,version,is_active,is_draft,needs_first_run_confirm,trigger_type) " +
            "VALUES ($1,'owner','Scope',$2::jsonb,1,TRUE,FALSE,FALSE,'manual')",
            [id, JSON.stringify(definition)]);
        return { id, title: 'Scope', version: 1, userId: 'owner', triggerType: 'manual', definition };
    }

    return { runs, runner, storeStub, create, get pg() { return db.pg; } };
}

module.exports = { automationRunDatabase };
