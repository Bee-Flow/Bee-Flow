'use strict';
/** The schema save, the business-rule revision and the model gate on one real
 * app-database transaction. No fixture bypass of the schema saver. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { app, model, totalWithTests, pgRulesEngine } = require('../lib/businessRules/rules.testkit');
const { pgliteDataModelSaver } = require('../../testUtils/pgliteDataModelSaver');
const { setModelSaveGate } = require('./modelSaveGate');
const engineFlag = require('../../utils/engineFlag');
const { modelSubject } = require('../../appStudio/goLive/modelGate.mts');

test('saving, checking, activating and replacing a policy uses exactly the accepted revision', async t => {
    const engine = pgRulesEngine(() => require('../../db').getClient());
    const { pg, init, close, saveDataModel } = pgliteDataModelSaver({
        applyMigration: engine.applyMigration, isPg: () => true,
    });
    engineFlag._setForTests('pg');
    t.after(async () => { engineFlag._setForTests(null); setModelSaveGate(null); await close(); });
    await init();
    await pg.query('INSERT INTO studio_apps (id, user_id, name) VALUES ($1,$2,$3)', [app.id, app.userId, 'Test']);
    const read = async () => (await pg.query('SELECT model, model_version FROM studio_app_data_meta WHERE app_id=$1', [app.id])).rows[0];
    const draft = { ...model, businessRules: { active: [], draft: [totalWithTests] } };
    const save = (next, expectedVersion, activateBusinessRules = false, actorId = app.userId) =>
        saveDataModel(app.id, app.userId, next, { expectedVersion, activateBusinessRules, goLive: { actorId } });
    const insert = amount => engine.exec(app.userId, app.id, 'INSERT INTO tasks(id, amount) VALUES(?, ?)', ['x', amount]);
    const written = await save(draft, 0);
    assert.equal(written.ok, true, JSON.stringify(written));
    const { model: saved } = await read();
    assert.equal((await save(saved, 0, true)).conflict, true);
    assert.equal((await save(saved, 1, true, 'another')).code, 'business_rule_invalid');
    await insert(11); // the draft has no effect, even when it would forbid this row
    await assert.rejects(save(saved, 1, true), { code: 'business_rule' });
    assert.equal((await read()).model_version, 1);
    await engine.exec(app.userId, app.id, 'DELETE FROM tasks');
    const target = { ...saved, businessRules: { active: saved.businessRules.draft, activeVersion: 2 } };
    assert.equal((await save(target, 1)).code, 'business_rule_invalid');
    let asked, approved = false;
    setModelSaveGate(async input => {
        asked = modelSubject(input.nextModel);
        if (!approved) return { status: 409, code: 'golive.ack', message: 'Acknowledge this change', details: {} };
        return null;
    });
    await assert.rejects(save(saved, 1, true), { code: 'golive.ack' });
    assert.equal(asked, modelSubject(target));
    approved = true;
    const promoted = await save(saved, 1, true);
    assert.equal(promoted.version, 2, JSON.stringify(promoted));
    assert.deepEqual(promoted.model, (await read()).model);
    assert.equal(promoted.model.businessRules.activatedBy, app.userId);
    assert.ok(Date.parse(promoted.model.businessRules.activatedAt));
    await assert.rejects(insert(11), { code: 'business_rule' });
    assert.equal((await save(model, 2)).code, 'business_rule_invalid');
    const dropping = structuredClone(promoted.model);
    dropping.businessRules.draft = [];
    assert.equal((await save(dropping, 2)).version, 3);
    await assert.rejects(insert(11), { code: 'business_rule' });
    assert.equal((await save(dropping, 3, true)).version, 4);
    assert.equal((await insert(11)).changes, 1);
});
