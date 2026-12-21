'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { baseModel } = require('../testUtils/studioAppDataHarness');

// Register on the route suite's SQLite fixture so its store calls and beforeEach resets are shared.
module.exports = function roleCases({ dispatch, makeApp, ORG, OWNER, membership, models, memberMutations, saveModelCalls, dbCalls }) {
    test('a stale owner membership and a failed lookup both stop a read before reaching the data store', async (t) => {
        const app = makeApp();
        const read = () => dispatch({ url: `/${app.id}/data/tables/tbl_tasks0/records`, user: 'alice', orgIds: [ORG] });
        membership.set(`${app.id}:alice`, 'owner');
        assert.strictEqual((await read()).statusCode, 403);
        t.mock.method(require('../stores/studioAppDataStore'), 'getMemberRole', async () => { throw new Error('Membership unavailable'); });
        const failure = await read();
        assert.strictEqual(failure.statusCode, 500);
        assert.ok(!JSON.stringify(failure.body).includes('Membership unavailable'));
        assert.strictEqual(dbCalls.length, 0);
    });

    test('owner can add + remove members', async () => {
        const app = makeApp();
        const add = await dispatch({ method: 'POST', url: `/${app.id}/members`, user: OWNER, body: { userId: 'newbie', roleKey: 'manager' } });
        assert.strictEqual(add.statusCode, 200);
        assert.deepStrictEqual(memberMutations.at(-1), { op: 'add', appId: app.id, ownerId: OWNER, memberUserId: 'newbie', roleKey: 'manager' });
        const rem = await dispatch({ method: 'DELETE', url: `/${app.id}/members/newbie`, user: OWNER });
        assert.strictEqual(rem.statusCode, 200);
        assert.strictEqual(memberMutations.at(-1).op, 'remove');
    });

    test('adding a member with a roleKey NOT in the model → 422 { error:invalid_role, roleKey, validRoles }', async () => {
        const app = makeApp(); // model roles: manager, member
        const r = await dispatch({ method: 'POST', url: `/${app.id}/members`, user: OWNER, body: { userId: 'x', roleKey: 'ghost' } });
        assert.strictEqual(r.statusCode, 422);
        assert.strictEqual(r.body.error, 'invalid_role');
        assert.strictEqual(r.body.roleKey, 'ghost');
        assert.deepStrictEqual([...r.body.validRoles].sort(), ['manager', 'member']);
        assert.strictEqual(memberMutations.length, 0, 'no member row written');
    });

    test('the schema accepts owner labels but refuses ownership assignments before saving', async () => {
        const app = makeApp();
        const model = baseModel();
        model.roles.push({ key: 'owner', label: 'App owner' });
        const save = (roleMapping) => dispatch({
            method: 'PUT', url: `/${app.id}/schema`, user: OWNER, body: { model: { ...model, roleMapping } },
        });
        assert.strictEqual((await save({ default: 'owner' })).statusCode, 422);
        assert.strictEqual((await save({ byGroup: { staff: 'owner' } })).statusCode, 422);
        assert.strictEqual(saveModelCalls.length, 0);
        assert.strictEqual((await save({ default: '', byGroup: { staff: 'member' } })).statusCode, 200);
        assert.strictEqual(saveModelCalls.length, 1);
    });

    test('a declared owner label never makes owner an assignable membership', async () => {
        const model = baseModel();
        model.roles.push({ key: 'owner', label: 'App owner' });
        const app = makeApp({ model });
        const r = await dispatch({ method: 'POST', url: `/${app.id}/members`, user: OWNER, body: { userId: 'x', roleKey: 'owner' } });
        assert.strictEqual(r.statusCode, 422);
        assert.deepStrictEqual([...r.body.validRoles].sort(), ['manager', 'member']);
        assert.strictEqual(memberMutations.length, 0);
    });

    test('omitted roleKey defaults to the built-in "member" and is accepted, even with no data model', async () => {
        const app = makeApp();
        models.delete(app.id); // no data model at all → valid roles = ['member']
        const r = await dispatch({ method: 'POST', url: `/${app.id}/members`, user: OWNER, body: { userId: 'plain' } });
        assert.strictEqual(r.statusCode, 200);
        assert.strictEqual(memberMutations.at(-1).roleKey, 'member');
    });
};
