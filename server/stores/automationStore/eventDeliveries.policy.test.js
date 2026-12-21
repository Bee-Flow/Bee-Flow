'use strict';
const { test, after, before } = require('node:test');
const assert = require('node:assert/strict');
const { pg, close } = require('../../testUtils/pglitePool').usePglitePool();
const { resolveRunPolicy } = require('../../core/automationRunner/runPolicy');
const { definitionForRun } = require('../../core/automationRunner/definitionForRun');
const { rowToAutomation } = require('./rowMappers');
const { claimEventDeliveries } = require('./eventDeliveries');

before(async () => {
    await pg.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, "organizationId" TEXT);
        CREATE TABLE projects (id TEXT PRIMARY KEY, stage_of TEXT, stage TEXT);
        INSERT INTO projects VALUES ('uat', 'dev', 'uat'), ('dev', NULL, 'dev');
    `);
    await require('./core').initDB();
});
after(close);

const definition = concurrency => JSON.stringify({
    trigger: { id: 'mail', type: 'trigger', kind: 'app_event', appEvent: { provider: 'gmail', event: 'mail.new' } },
    steps: [],
    runPolicy: { concurrency },
});

async function setup(live, working, managed) {
    await pg.exec('DELETE FROM automation_event_deliveries; DELETE FROM automation_event_subscriptions; DELETE FROM automations;');
    const { rows } = await pg.query(
        `INSERT INTO automations (id,user_id,title,definition_json,version,live_definition_json,live_version,
             is_active,is_draft,needs_first_run_confirm,trigger_type,last_status,project_id)
         VALUES ('a','u','test',$1::jsonb,2,$2::jsonb,1,TRUE,FALSE,FALSE,'app_event','running',$3) RETURNING *`,
        [definition(working), definition(live), managed ? 'uat' : 'dev'],
    );
    await pg.exec(`
        INSERT INTO automation_event_subscriptions (id, automation_id,user_id,provider,event_type)
             VALUES ('sub','a','u','gmail','mail.new');
        INSERT INTO automation_event_deliveries (subscription_id,sealed_payload) VALUES ('sub','unused-by-claim');
    `);
    const selected = definitionForRun(rowToAutomation(rows[0]), { mode: 'live', triggerKind: 'app_event', managed });
    return resolveRunPolicy(selected.definition).concurrency;
}

for (const managed of [false, true]) {
    for (const live of ['serial', 'parallel']) {
        for (const working of ['serial', 'parallel']) {
            test(`event claim agrees with the runner (managed=${managed}, live=${live}, working=${working})`, async () => {
                const expected = await setup(live, working, managed);
                assert.equal(expected, managed ? live : working);
                assert.equal((await claimEventDeliveries(1)).length, expected === 'parallel' ? 1 : 0);
                if (expected !== 'serial') return;
                await pg.query("UPDATE automations SET last_status='success'");
                assert.equal((await claimEventDeliveries(1)).length, 1);
            });
        }
    }
}
