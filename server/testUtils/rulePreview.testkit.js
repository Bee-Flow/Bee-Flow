'use strict';
const assert = require('node:assert/strict');
const { baseModel } = require('./studioAppDataHarness');

async function checkRulePreview({ makeApp, seedRow, dispatch, dbCalls, saveModelCalls, onSave, OWNER }) {
    const { totalWithTests } = require('../stores/lib/businessRules/rules.testkit');
    const model = { ...baseModel(), businessRules: { active: [], draft: [totalWithTests] } };
    const app = makeApp({ model });
    seedRow({ id: 'hidden-record', by: 'another-user', region: 'hidden-area', amount: 11 });
    const send = (args, user = OWNER) => dispatch({
        method: 'PUT', url: '/' + app.id + '/schema', user, body: { expectedVersion: 1, model, ...args },
    });
    const stranger = await send({ dryRun: true }, 'stranger');
    assert.ok([403, 404].includes(stranger.statusCode));
    assert.deepEqual(dbCalls, []);
    const dry = await send({ dryRun: true });
    assert.equal(dry.statusCode, 200, JSON.stringify(dry.body));
    assert.deepEqual(dry.body.rulePreview.conflicts, [{ ruleId: totalWithTests.id, message: totalWithTests.message }]);
    assert.deepEqual(dry.body.rulePreview.tests.map(t => [t.allowed, t.expected]), [[true, true], [false, false]]);
    assert.ok(!JSON.stringify(dry.body).includes('hidden-'));
    assert.equal(saveModelCalls.length, 0);
    assert.deepEqual(dbCalls.map(c => [c.ownerId, c.appId]), [[OWNER, app.id]]);
    const promoted = { ...model, businessRules: { active: [totalWithTests], activeVersion: 2 } };
    onSave({ ok: true, model: promoted, version: 2 });
    const saved = await send({ activateBusinessRules: true });
    assert.equal(saved.statusCode, 200);
    assert.deepEqual(saved.body.model, promoted);
    const call = saveModelCalls.at(-1);
    assert.equal(call.opts.goLive.actorId, OWNER);
    assert.equal(call.opts.activateBusinessRules, true);
    assert.equal(call.model.modelVersion, 3);
    assert.equal((await send({ activateBusinessRules: 'yes' })).statusCode, 400);
}

async function checkRuleWrites({ memdb, makeApp, seedRow, dispatch, membership, ORG }) {
    const { installSqlite } = require('../stores/lib/appRuleTransactions.mts');
    const { totalWithTests, transition, policy, parent } = require('../stores/lib/businessRules/rules.testkit');
    const app = makeApp(); // The request still has the model from before activation.
    const base = '/' + app.id + '/data/tables/' + parent.id + '/records';
    const patch = (user, values, orgIds = [ORG]) => dispatch({ method: 'PATCH', url: base + '/own', user, orgIds, body: { values } });
    membership.set(app.id + ':lead', 'manager');
    seedRow({ id: 'hidden-record', by: 'another-user', title: 'Private', amount: 8 });
    seedRow({ id: 'own', by: 'writer', title: 'pending', amount: 1 });
    installSqlite(memdb, policy([totalWithTests, transition]));
    try {
        const stranger = await patch('writer', { title: 'done' }, ['other-org']);
        assert.ok([403, 404].includes(stranger.statusCode));
        const post = await dispatch({ method: 'POST', url: base, user: 'writer', orgIds: [ORG],
            body: { values: { region: 'EU', amount: 2 } } });
        for (const result of [post, await patch('writer', { amount: 3 })]) {
            assert.equal(result.statusCode, 422, JSON.stringify(result.body));
            assert.equal(result.body.code, 'business_rule');
            assert.equal(result.body.error, totalWithTests.message);
            assert.doesNotMatch(JSON.stringify(result.body), /hidden-record|another-user|Private/);
        }
        assert.equal((await patch('writer', { title: 'done' })).statusCode, 422);
        assert.equal((await patch('writer', { amount: 2 })).statusCode, 200);
        assert.equal((await patch('lead', { title: 'done' })).statusCode, 200);
        const rows = memdb.prepare('SELECT title, amount FROM tasks ORDER BY id').all();
        assert.deepEqual(rows, [{ title: 'Private', amount: 8 }, { title: 'done', amount: 2 }]);
    } finally {
        memdb.exec('DROP TABLE "_bf_business_rules"');
    }
}

module.exports = { checkRulePreview, checkRuleWrites };
