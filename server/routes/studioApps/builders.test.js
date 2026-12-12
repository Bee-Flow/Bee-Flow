'use strict';
/**
 * The app-builder role (routes/studioApps/builders.mts): the owner adds a member of the app's
 * organisation, a builder works on the app without the manage_apps permission, and the role never
 * opens a route behind that permission (403, so writing code in a row step stays with app
 * management). Real routers behind their real gates over PGlite (testUtils/studioAppBuilders.js).
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/builders.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { useBuilderOrg, OWNER, BUILDER, BUILDER_TWO, MEMBER, OUTSIDER } = require('../../testUtils/studioAppBuilders');

const org = useBuilderOrg();
let appId = '';
/** @type {ReturnType<typeof org.serve>} */
let api;

before(async () => {
    appId = await org.setup();
    api = org.serve(require('../studioApps'));
}, { timeout: 120_000 });
after(() => org.close());

test('the owner adds a member of the organisation as a builder; an outsider is refused', async () => {
    const added = await api.call('POST', `/api/studio-apps/${appId}/builders`, { user: OWNER, body: { userId: BUILDER.id } });
    assert.equal(added.status, 201, added.text);
    assert.equal(added.body.builder.email, BUILDER.email);
    const again = await api.call('POST', `/api/studio-apps/${appId}/builders`, { user: OWNER, body: { userId: BUILDER.id } });
    assert.equal(again.status, 200);
    assert.equal(again.body.added, false);
    const outsider = await api.call('POST', `/api/studio-apps/${appId}/builders`, { user: OWNER, body: { userId: OUTSIDER.id } });
    assert.equal(outsider.status, 400);
    assert.match(outsider.body.error, /organisation/);
});

test('a builder sees who builds the app; a stranger gets the 404 of an unknown app', async () => {
    const list = await api.call('GET', `/api/studio-apps/${appId}/builders`, { user: BUILDER });
    assert.equal(list.status, 200, list.text);
    assert.equal(list.body.role, 'builder');
    assert.deepEqual(list.body.people.map((p) => [p.userId, p.role]), [[OWNER.id, 'owner'], [BUILDER.id, 'builder']]);
    const stranger = await api.call('GET', `/api/studio-apps/${appId}/builders`, { user: BUILDER_TWO });
    assert.equal(stranger.status, 404);
    const outsider = await api.call('GET', `/api/studio-apps/${appId}/builders`, { user: OUTSIDER });
    assert.equal(outsider.status, 404);
});

test('the role gives no manage_apps: a builder gets 403 on every route behind that gate', async () => {
    for (const [method, path, body] of [
        ['POST', `/api/studio-apps/${appId}/builders`, { userId: BUILDER_TWO.id }],
        ['PUT', `/api/studio-apps/${appId}/definition`, { definition: { screens: [] }, baseVersion: 1 }],
        ['PATCH', `/api/studio-apps/${appId}/publish`, { isPublished: true }],
        ['DELETE', `/api/studio-apps/${appId}`, undefined],
    ]) {
        const res = await api.call(method, path, { user: BUILDER, body });
        assert.equal(res.status, 403, `${method} ${path}: ${res.status} ${res.text.slice(0, 160)}`);
    }
});

test('a builder may leave, but only the owner removes another builder', async () => {
    await api.call('POST', `/api/studio-apps/${appId}/builders`, { user: OWNER, body: { userId: BUILDER_TWO.id } });
    const other = await api.call('DELETE', `/api/studio-apps/${appId}/builders/${BUILDER_TWO.id}`, { user: BUILDER });
    assert.equal(other.status, 403);
    const leave = await api.call('DELETE', `/api/studio-apps/${appId}/builders/${BUILDER_TWO.id}`, { user: BUILDER_TWO });
    assert.equal(leave.status, 200, leave.text);
    const gone = await api.call('GET', `/api/studio-apps/${appId}/builders`, { user: BUILDER_TWO });
    assert.equal(gone.status, 403, 'someone who left hears they no longer build it, not "not found"');
    assert.equal(gone.body.code, 'no_longer_builder');
});

/** The sentence key a refusal carries for the editor. */
const sentenceOf = (body) => (body.details && body.details.msg) || body.msg || {};

test('a builder the owner removes is told: a notification, and every building route says they no longer build the app', async () => {
    const notifications = require('../../stores/notificationStore');
    assert.equal((await api.call('POST', `/api/studio-apps/${appId}/builders`, { user: OWNER, body: { userId: BUILDER_TWO.id } })).status, 201, 'someone who left can be added again');
    const draft = await api.call('GET', `/api/studio-apps/${appId}/draft`, { user: BUILDER_TWO });
    assert.equal(draft.status, 200, draft.text);
    const removed = await api.call('DELETE', `/api/studio-apps/${appId}/builders/${BUILDER_TWO.id}`, { user: OWNER });
    assert.equal(removed.status, 200, removed.text);
    const told = (await notifications.getNotifications(BUILDER_TWO.id)).find((n) => n.link === '/app/studio/apps');
    assert.ok(told, 'the removed builder gets a notification');
    assert.match(told.title, /no longer build/);

    for (const [method, path, body] of [
        ['GET', `/api/studio-apps/${appId}/draft`, undefined],
        ['PUT', `/api/studio-apps/${appId}/draft`, { saves: [{ part: 'order', baseRevision: 1, content: [] }] }],
        ['GET', `/api/studio-apps/${appId}/data-model/parts`, undefined],
        ['GET', `/api/studio-apps/${appId}`, undefined],
    ]) {
        const res = await api.call(method, path, { user: BUILDER_TWO, body });
        assert.equal(res.status, 403, `${method} ${path}: ${res.status} ${res.text.slice(0, 160)}`);
        assert.equal(res.body.code, 'no_longer_builder', `${method} ${path}`);
        assert.equal(sentenceOf(res.body)['key'], 'studio_builders.no_longer_builder', res.text);
    }
    // A stranger still learns nothing about the app.
    assert.equal((await api.call('GET', `/api/studio-apps/${appId}/draft`, { user: MEMBER })).status, 404);

    // Published to them, the app opens for use, and the answer says they no longer build it.
    const { run } = require('../../db');
    await run(`UPDATE studio_apps SET is_published = TRUE, published_definition = definition WHERE id = $1`, [appId]);
    const read = await api.call('GET', `/api/studio-apps/${appId}`, { user: BUILDER_TWO });
    assert.equal(read.status, 200, read.text);
    assert.deepEqual([read.body.readOnly, read.body.noLongerBuilds], [true, true]);
    await run(`UPDATE studio_apps SET is_published = FALSE WHERE id = $1`, [appId]);
});

test('a former builder who has left the organisation is a stranger: the same answer as anyone outside it', async () => {
    const userStore = require('../../stores/userStore');
    await userStore.updateUser(BUILDER_TWO.id, { organizationId: 'org-builders-other' });
    const asOutsider = { ...BUILDER_TWO, organizationId: 'org-builders-other' };
    for (const path of ['', '/draft', '/builders', '/data-model/parts']) {
        const left = await api.call('GET', `/api/studio-apps/${appId}${path}`, { user: asOutsider });
        const stranger = await api.call('GET', `/api/studio-apps/${appId}${path}`, { user: OUTSIDER });
        assert.deepEqual([left.status, left.body.code ?? null, left.body.error], [stranger.status, stranger.body.code ?? null, stranger.body.error], path);
        assert.equal(left.status, 404, path);
    }
    await userStore.updateUser(BUILDER_TWO.id, { organizationId: 'org-builders' });
});

test('adding and removing a builder are in the audit log', async () => {
    const { run } = require('../../db');
    const { rows } = await run(`SELECT action, new_values FROM access_audit_log WHERE target_id = $1 ORDER BY created_at`, [appId]);
    const actions = rows.map((r) => r.action);
    assert.ok(actions.includes('studio_app_builder_added'), actions.join(', '));
    assert.ok(actions.includes('studio_app_builder_removed'), actions.join(', '));
});
