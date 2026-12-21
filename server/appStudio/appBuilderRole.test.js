'use strict';
/**
 * The second person under the policy `block` comes from the app-builder role (appBuilderRole.mts,
 * registered at boot in boot/lateBoundPorts.js): an acknowledgement counts when someone with the
 * role gave it, never when the one who made the change did, and never when someone outside the role did.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/appBuilderRole.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { appBuilderIds } = require('./appBuilderRole.mts');
const secondPerson = require('./goLive/secondPerson.mts');

const APP = { id: 'app_1', userId: 'owner' };
const reviewed = keys => ({ subject: 'fp1', keys, lines: keys.map(key => ({ key, text: key })) });
const builders = { listBuilders: async () => [{ userId: 'bea' }, { userId: 'bo' }, { userId: 'owner' }] };
// Everyone listed holds the role and may build apps, unless a test says otherwise.
const holds = { roleOf: async (app, id) => (id === app.userId ? 'owner' : 'builder'), mayBuild: async () => true };

test('the role: the owner and every builder, each once', async () => {
    assert.deepEqual(await appBuilderIds(APP, builders, holds), ['owner', 'bea', 'bo']);
});

test('under block only someone with the role is the second person, and never the one who made the change', async () => {
    secondPerson.setAppBuilderResolver((app) => appBuilderIds(app, builders, holds));
    const approval = (decidedBy, keys, requestedBy = 'bea') => ({ id: `a_${decidedBy}`, status: 'approved', context: reviewed(keys), requestedBy, decidedBy });
    const port = {
        listApprovals: async () => [
            approval('outsider', ['k_outsider']),
            approval('bea', ['k_self']),
            approval('bo', ['k_builder']),
            approval('owner', ['k_owner']),
        ],
        createApproval: async () => ({ id: 'new' }),
    };
    // Bea made the change: her own acknowledgement and one from outside the role do not count.
    assert.deepEqual((await secondPerson.secondAcks(APP, 'fp1', 'bea', port)).sort(), ['k_builder', 'k_owner']);
    const asked = await secondPerson.askSecondPerson(APP, 'bea', { ...reviewed(['k']), codes: {} }, port);
    assert.equal(asked.ok, true);
    assert.equal(asked.approvers, 2, 'the owner and the other builder are asked, not the one who changed it');
    secondPerson.setAppBuilderResolver(null);
});

test('a listed builder who left the organisation or may no longer build apps is not a second person', async () => {
    const checks = {
        roleOf: async (app, id) => (id === app.userId ? 'owner' : id === 'bea' ? null : 'builder'),
        mayBuild: async (id) => id !== 'bo',
    };
    assert.deepEqual(await appBuilderIds(APP, builders, checks), ['owner']);
    secondPerson.setAppBuilderResolver((app) => appBuilderIds(app, builders, checks));
    const approval = (decidedBy, keys) => ({ id: `a_${decidedBy}`, status: 'approved', context: reviewed(keys), requestedBy: 'x', decidedBy });
    const port = { listApprovals: async () => [approval('bea', ['k_left']), approval('bo', ['k_lost'])], createApproval: async () => ({ id: 'new' }) };
    assert.deepEqual(await secondPerson.secondAcks(APP, 'fp1', 'owner', port), [], 'their acknowledgements do not count');
    const asked = await secondPerson.askSecondPerson(APP, 'owner', { ...reviewed(['k']), codes: {} }, port);
    assert.equal(asked.ok, false, 'nobody else holds the role now');
    secondPerson.setAppBuilderResolver(null);
});

test('the request for a second person says each line it asks about, and the way to the app\'s check', async () => {
    secondPerson.setAppBuilderResolver(async () => ['owner', 'bo']);
    const made = [];
    const port = { listApprovals: async () => [], createApproval: async (row) => { made.push(row); return { id: 'apr_1' }; } };
    const asked = [{ key: 'table_wider:sales:orders.read', text: 'Role Sales reads every row of table Orders, where it read its own.', msg: { key: 'studio_golive.table_wider' } }];
    await secondPerson.askSecondPerson(APP, 'bo', { subject: 'fp1', keys: asked.map((one) => one['key']), codes: { table_wider: 1 }, lines: asked }, port);
    assert.match(made[0].detailsMd, /^- Role Sales reads every row of table Orders, where it read its own\\\.$/m);
    assert.match(made[0].detailsMd, /\/app\/studio\/apps\/app_1/);
    assert.doesNotMatch(made[0].detailsMd, /table_wider: 1/, 'not a count of codes');
    assert.deepEqual(made[0].context.lines.map((one) => one.msg['key']), ['studio_golive.table_wider']);
    secondPerson.setAppBuilderResolver(null);
});

test('a name or label from the app reads as plain text in the request, never as a link', async () => {
    secondPerson.setAppBuilderResolver(async () => ['owner', 'bo']);
    const made = [];
    const port = { listApprovals: async () => [], createApproval: async (row) => { made.push(row); return { id: 'apr_1' }; } };
    const asked = [{ key: 'screen_reached:sales:scr_x', text: 'New access: Sales can now open the screen “[Open the check](https://evil.example)”.' }];
    await secondPerson.askSecondPerson(APP, 'bo', { subject: 'fp1', keys: ['screen_reached:sales:scr_x'], codes: {}, lines: asked }, port);
    assert.ok(made[0].detailsMd.includes('\\[Open the check\\]\\(https://evil\\.example\\)'), made[0].detailsMd);
    assert.ok(!made[0].detailsMd.includes('](https://evil'), 'no link the renderer would make');
    secondPerson.setAppBuilderResolver(null);
});
