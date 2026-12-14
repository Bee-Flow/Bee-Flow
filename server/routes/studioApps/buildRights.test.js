'use strict';
/**
 * The one decision table of what an app builder may do (appStudio/buildRights.mts), over the real
 * routes of /api/studio-apps: a builder of an app that is not published finds it in the Studio list,
 * opens it, reads its data model, its rows in the designer, its tests, its check and its AI
 * capabilities, and runs its draft in the preview as a person of the app; every owner's route
 * answers the builder `owner_only` (403) with the same sentence by key; a stranger gets the 404 of an
 * unknown app. Every `/:id` route of the Studio router is in the table or behind a build gate. A
 * plain member who cannot build is not made a builder, and a new builder is told. A builder the owner
 * removed is refused on every route of the table at once. Real routers
 * behind their real gates over PGlite (testUtils/studioAppBuilders.js).
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/buildRights.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { useBuilderOrg, OWNER, BUILDER, MEMBER, OUTSIDER } = require('../../testUtils/studioAppBuilders');
const { holds, rightOfRoute, builderMayUse, rightsOf, BUILD_RIGHTS, ROUTE_RIGHTS } = require('../../appStudio/buildRights.mts');

const org = useBuilderOrg();
let appId = '';
/** @type {ReturnType<typeof org.serve>} */
let api;
const url = (path) => `/api/studio-apps/${appId}${path}`;

// The owner's rows: nobody without an app role reads or writes them through the app.
const ACCESS = { default: 'none', roles: { member: { read: 'own', create: true, update: 'own', delete: 'none' } }, rowFilters: {} };

before(async () => {
    appId = await org.setup({ definition: {
        screens: [{ id: 'home', name: 'Home', sections: [] }],
        actions: { a_send: { kind: 'sequence', name: 'Send', steps: [{ id: 's1', kind: 'set_variable', name: 'x', value: 1 }] } },
    } });
    await require('../../stores/studioAppDataStore').saveDataModel(appId, OWNER.id, {
        roles: [{ key: 'member' }], roleMapping: { default: null, byGroup: {} },
        tables: [{ id: 'tbl_deals', key: 'deals', name: 'Deals', access: ACCESS, fields: [{ id: 'fld_title', key: 'title', type: 'text' }] }],
    });
    const all = express.Router();
    all.use(require('../studioApps'));
    all.use(require('../studioAppData'));
    all.use(require('../studioAppsRun'));
    all.use(require('../studioAppAssets.mts').studioAppAssetsRouter);
    all.use(require('../studioAppFiles'), require('../studioAppBrowse'), require('../studioAppDocuments'));
    api = org.serve(all);
    const added = await api.call('POST', url('/builders'), { user: OWNER, body: { userId: BUILDER.id } });
    assert.equal(added.status, 201, added.text);
}, { timeout: 120_000 });
after(() => org.close());

test('the table: a builder reads and builds, the rest is the owner\'s; a route not in it is the owner\'s', () => {
    assert.equal(holds('owner', 'publish'), true);
    for (const right of ['app', 'draft', 'data_model', 'rows', 'preview', 'app_use', 'tests', 'code', 'golive', 'ai_capabilities', 'screens', 'data_model_objects', 'tests_write', 'tests_run', 'ai_builder']) {
        assert.equal(holds('builder', right), true, right);
    }
    // The AI builder is a builder's too: what it changes waits for the owner like a builder's own (builderTurn.test.js).
    for (const right of ['publish', 'roles', 'builders', 'code_write', 'sources', 'policy', 'decide_changes', 'versions', 'run_log']) {
        assert.equal(holds('builder', right), false, right);
    }
    assert.equal(rightOfRoute('get', '/:id/tests'), 'tests');
    assert.equal(rightOfRoute('post', '/:id/tests/run'), 'tests_run');
    assert.equal(builderMayUse('PATCH', '/:id/publish'), false);
    // The tests run in the app's test copy, where nothing acts as the owner.
    assert.equal(builderMayUse('POST', '/:id/tests/run'), true);
    assert.equal(rightOfRoute('put', '/:id/tests/data'), 'tests_write');
    assert.deepEqual(Object.keys(rightsOf('builder')).sort(), Object.keys(BUILD_RIGHTS).sort());
});

test('a builder finds an app that is not published, opens it, and reads what building it needs', async () => {
    const mine = await api.call('GET', '/api/studio-apps/mine', { user: BUILDER });
    assert.equal(mine.status, 200, mine.text);
    assert.equal(mine.body.apps.find((a) => a.id === appId)?.buildRole, 'builder', 'the app is in the builder\'s Studio list');
    const row = await api.call('GET', url(''), { user: BUILDER });
    assert.equal(row.status, 200, row.text);
    assert.equal(row.body.app.rights.publish, false);
    const schema = await api.call('GET', url('/schema'), { user: BUILDER });
    assert.equal(schema.status, 200, schema.text);
    assert.equal(schema.body.model?.tables?.[0]?.name ?? schema.body.tables?.[0]?.name, 'Deals', 'the real tables, not an empty model');
    for (const path of ['/tests', '/golive', '/ai-capabilities', '/runtime?draft=1', '/data/tables']) {
        const res = await api.call('GET', url(path), { user: BUILDER });
        assert.equal(res.status, 200, `${path}: ${res.text}`);
    }
});

test('a builder writes a test of the app and runs it in the test copy, where nothing acts as the owner', async () => {
    const saved = await api.call('POST', url('/tests'), { user: BUILDER, body: { kind: 'action', target: { actionId: 'a_send' }, name: 'sends', spec: { expect: [{ path: 'sent.count', op: 'eq', value: 0 }] } } });
    assert.ok([200, 201].includes(saved.status), saved.text);
    const run = await api.call('POST', url('/tests/run'), { user: BUILDER, body: { tier: 'full' } });
    assert.equal(run.status, 200, run.text);
    assert.equal(run.body.place, 'twin', 'it ran in the test copy of the app');
    const data = await api.call('PUT', url('/tests/data'), { user: BUILDER, body: { tables: { tbl_deals: [{ title: 'A test deal' }] } } });
    assert.equal(data.status, 200, data.text);
});

test('a builder reads the rows in the designer, but writes and deletes rows only as a person of the app', async () => {
    const own = await api.call('POST', url('/data/tables/tbl_deals/records'), { user: OWNER, body: { values: { title: 'owner row' } } });
    assert.ok([200, 201].includes(own.status), own.text);
    const id = own.body.record?.id ?? own.body.id;
    const list = await api.call('GET', url('/data/tables/tbl_deals/records'), { user: BUILDER });
    assert.equal(list.status, 200, list.text);
    assert.match(list.text, /owner row/, 'the designer shows every row');
    // No app role, and the table opens nothing to someone without one: the app's own rules refuse.
    const made = await api.call('POST', url('/data/tables/tbl_deals/records'), { user: BUILDER, body: { values: { title: 'builder row' } } });
    assert.equal(made.status, 403, made.text);
    const del = await api.call('DELETE', url(`/data/tables/tbl_deals/records/${id}`), { user: BUILDER });
    assert.equal(del.status, 403, del.text);
    assert.match((await api.call('GET', url('/data/tables/tbl_deals/records'), { user: OWNER })).text, /owner row/, 'the owner\'s row is still there');
});

test('a builder runs the draft of an app that is not published in the preview, and sees its images', async () => {
    // The step is found in the draft (the app has no published version): a variable step runs in the
    // browser, so the server says so instead of the 404 of an unknown app or action.
    const step = await api.call('POST', url('/actions/a_send/step?draft=1'), { user: BUILDER, body: { stepIndex: 0 } });
    assert.equal(step.status, 400, step.text);
    assert.match(step.body.error, /does not run on the server/);
    const assets = await api.call('GET', url('/assets'), { user: BUILDER });
    assert.equal(assets.status, 200, assets.text);
    // A stranger still finds no app to run.
    assert.equal((await api.call('POST', url('/actions/a_send/step?draft=1'), { user: OUTSIDER, body: { stepIndex: 0 } })).status, 404);
});

test('every owner\'s route answers a builder owner_only, the same way; a stranger gets the 404 of an unknown app', async () => {
    const owners = [
        ['PATCH', '/publish', { isPublished: true }],
        ['PUT', '/schema', { model: { tables: [] } }],
        ['GET', '/triggers', undefined],
        ['POST', '/pending-changes/apc_none/confirm', { seen: '2026-01-01T00:00:00.000Z' }],
        ['POST', '/builders', { userId: MEMBER.id }],
        ['PUT', '/golive/policy', { policy: 'off' }],
        ['GET', '/versions', undefined],
        ['GET', '/runs', undefined],
        ['POST', '/check', {}],
        ['GET', '/public-pages', undefined],
        ['GET', '/data/export', undefined],
        ['PUT', '', { name: 'Renamed' }],
    ];
    for (const [method, path, body] of owners) {
        const res = await api.call(method, url(path), { user: BUILDER, body });
        assert.equal(res.status, 403, `${method} ${path}: ${res.text}`);
        assert.equal(res.body.code, 'owner_only', `${method} ${path}`);
        assert.deepEqual(res.body.details?.msg, { key: 'studio_builders.owner_only' }, `${method} ${path}`);
    }
    for (const path of ['', '/tests', '/schema', '/golive', '/draft']) {
        assert.equal((await api.call('GET', url(path), { user: OUTSIDER })).status, 404, path);
    }
});

test('a member who cannot use the Studio is not made a builder: the owner hears what an administrator gives first', async () => {
    const res = await api.call('POST', url('/builders'), { user: OWNER, body: { userId: MEMBER.id } });
    assert.equal(res.status, 422, res.text);
    assert.equal(res.body.code, 'cannot_build');
    assert.deepEqual(res.body.details.msg, { key: 'studio_builders.cannot_build', values: { name: MEMBER.displayName } });
    const people = (await api.call('GET', url('/builders'), { user: OWNER })).body.people;
    assert.equal(people.some((p) => p.userId === MEMBER.id), false);
    // Both sides see names, not e-mail addresses, in the list.
    assert.deepEqual(people.map((p) => p.name), [OWNER.displayName, BUILDER.displayName]);
    // A person picker by name, for the builder too, without an e-mail address in it.
    const read = await api.call('GET', url('/builders'), { user: BUILDER });
    assert.ok(read.body.directory.some((d) => d.id === MEMBER.id && d.name === MEMBER.displayName), read.text);
    assert.equal(read.text.includes(MEMBER.email), false);
});

test('a new builder gets a notification with a link to the app, in the product only', async () => {
    const notifications = require('../../stores/notificationStore');
    const list = await notifications.getNotifications(BUILDER.id);
    const notice = list.find((n) => String(n.link || '').includes(appId));
    assert.ok(notice, 'the builder is told');
    assert.equal(notice.link, `/app/studio/apps/${appId}`);
    assert.match(notice.title, /Built together/);
});

test('every /:id route of the Studio router is in the table or behind a build gate', () => {
    const GATES = new Set(['requireManageApps', 'gateOwnedApp', 'gateBuildableApp', 'gateBuilder']);
    // Routes that decide in their handler through access.js buildAccessOf (the table, by route).
    const DECIDES_ITSELF = new Set(['GET /:id/code/artifacts/:digest', 'POST /:id/code/errors']);
    const loose = [];
    const walk = (router) => {
        for (const layer of router.stack || []) {
            if (layer.route) {
                const names = layer.route.stack.map((l) => l.handle?.name || l.name);
                for (const m of Object.keys(layer.route.methods)) {
                    const id = `${m.toUpperCase()} ${layer.route.path}`;
                    if (!String(layer.route.path).startsWith('/:id')) continue;
                    if (!names.some((n) => GATES.has(n)) && rightOfRoute(m, layer.route.path) === null && !DECIDES_ITSELF.has(id)) loose.push(id);
                }
            } else if (layer.handle?.stack) walk(layer.handle);
        }
    };
    walk(require('../studioApps'));
    assert.deepEqual(loose, [], 'a route a builder could reach without the table deciding');
});

test('a builder without an app role runs nothing in the draft that acts with the owner\'s credentials', async () => {
    const { run } = require('../../db');
    const { rows } = await run('SELECT definition FROM studio_apps WHERE id = $1', [appId]);
    const def = typeof rows[0].definition === 'string' ? JSON.parse(rows[0].definition) : rows[0].definition;
    const refund = { kind: 'sequence', steps: [{ id: 's1', kind: 'set_variable', name: 'x', value: 1 }, { id: 's2', kind: 'http_request', connectorId: 'con_shop', method: 'POST', path: '/refunds' }] };
    const wired = { ...def, actions: { ...def.actions, a_refund: refund }, screens: [{ ...def.screens[0], sections: [{ id: 'sec_open', children: [{ id: 'btn_refund', type: 'button', props: { label: 'Refund' }, onClick: 'a_refund' }] }] }] };
    await run('UPDATE studio_apps SET definition = $2 WHERE id = $1', [appId, JSON.stringify(wired)]);
    try {
        // The page names each step by its place and its kind, as the runtime sends it.
        for (const [stepIndex, kind] of [[0, 'set_variable'], [1, 'http_request']]) {
            const res = await api.call('POST', url(`/actions/a_refund/step?draft=1`), { user: BUILDER, body: { stepIndex, kind } });
            assert.ok([400, 403].includes(res.status), `step ${stepIndex}: ${res.text}`);
            if (kind === 'http_request') assert.equal(res.status, 403, res.text);
        }
        // An action without such a step still runs in the preview as before.
        assert.notEqual((await api.call('POST', url('/actions/a_send/step?draft=1'), { user: BUILDER, body: { stepIndex: 0 } })).status, 403);
    } finally {
        await run('UPDATE studio_apps SET definition = $2 WHERE id = $1', [appId, JSON.stringify(def)]);
    }
});

test('a builder who lost the right to build apps reads and runs nothing as a builder', async () => {
    const userStore = require('../../stores/userStore');
    await userStore.updateUser(BUILDER.id, { orgRole: 'member' });
    const { invalidatePermissionCache } = require('../../auth/permissionsCache');
    await invalidatePermissionCache(BUILDER.id);
    const demoted = { ...BUILDER, orgRole: 'member' };
    try {
        const row = await api.call('GET', url(''), { user: demoted });
        assert.notEqual(row.body?.buildRole, 'builder', row.text);
        assert.equal(row.body?.app?.definition, undefined, 'no draft');
        for (const path of ['/runtime?draft=1', '/data/tables', '/code', '/draft']) {
            const res = await api.call('GET', url(path), { user: demoted });
            assert.ok(res.status === 403 || res.status === 404 || res.body?.draft !== true, `${path}: ${res.status} ${res.text.slice(0, 120)}`);
            assert.ok(res.status !== 200 || res.body?.draft !== true, `${path} answers no draft`);
        }
        const run = await api.call('POST', url('/actions/a_send/step?draft=1'), { user: demoted, body: { stepIndex: 0 } });
        assert.equal(run.status, 404, run.text);
        const mine = await api.call('GET', '/api/studio-apps/mine', { user: demoted });
        assert.ok(!(mine.body.apps ?? []).some((a) => a.id === appId), 'not in their Studio list');
    } finally {
        await userStore.updateUser(BUILDER.id, { orgRole: BUILDER.orgRole });
        await invalidatePermissionCache(BUILDER.id);
    }
    assert.equal((await api.call('GET', url('/draft'), { user: BUILDER })).status, 200, 'with the right back, they build again');
});

test('a builder the owner removed is refused on every route a builder had, at once', async () => {
    assert.equal((await api.call('DELETE', url(`/builders/${BUILDER.id}`), { user: OWNER })).status, 200);
    const ids = { tableId: 'tbl_deals', recordId: 'rec_none', actionId: 'a_send', runId: 'run_none', jobId: 'job_none', docId: 'doc_none', assetId: 'ast_none', fileId: 'fil_none', testId: 'tst_none', userId: BUILDER.id, version: '1' };
    // A request each route accepts as a request, so what answers is the gate, not the shape of the body.
    const asked = {
        'POST /:id/actions/:actionId/step': ['?draft=1', { stepIndex: 0 }],
        'POST /:id/actions/:actionId/step/stream': ['?draft=1', { stepIndex: 0 }],
        'POST /:id/ai/chat': ['?draft=1', { nodeId: 'cmp_chat', messages: [] }],
        'GET /:id/code/file': ['?path=components/Card/index.tsx', undefined],
        'POST /:id/code/check-model': ['', { model: {} }],
        'POST /:id/data/batch': ['', { reads: [{ tableId: 'tbl_deals' }] }],
        'GET /:id/documents': ['?node=cmp_doc&draft=1', undefined],
        'GET /:id/documents/:docId': ['?node=cmp_doc&draft=1', undefined],
        'GET /:id/documents/:docId/versions': ['?node=cmp_doc&draft=1', undefined],
        'POST /:id/documents/compare': ['?draft=1', { node: 'cmp_doc', left: { documentId: 'doc_a' }, right: { documentId: 'doc_b' } }],
    };
    // GET /:id/ref answers every signed-in caller and names nothing to a non-owner (crud.js), by design. An upload
    // is a multipart body, read before the app is; its handler refuses as the attachment reads do.
    const skipped = new Set(['GET /:id/ref', 'POST /:id/data/attachments']);
    const answers = [];
    for (const route of Object.keys(ROUTE_RIGHTS).filter((r) => !skipped.has(r))) {
        const [method, pattern] = route.split(' ');
        const [query, body] = asked[route] ?? ['', method === 'GET' ? undefined : {}];
        const path = pattern.replace('/:id', '').replace(/:(\w+)/g, (_m, name) => ids[name]) + query;
        const res = await api.call(method, url(path), { user: BUILDER, body });
        answers.push({ route, status: res.status, code: res.body?.code, routed: !String(res.text).startsWith('<') });
    }
    assert.deepEqual(answers.filter((a) => !a.routed), [], 'every route is served here, so its own gate answers');
    assert.deepEqual(answers.filter((a) => a.status !== 403 && a.status !== 404), [], 'every route refuses');
    // A refusal that is not the 404 of an unknown app says why: they no longer build it (never "only the owner").
    assert.deepEqual(answers.filter((a) => a.status === 403 && a.code !== 'no_longer_builder'), []);
    for (const route of ['GET /:id', 'GET /:id/draft', 'PUT /:id/draft', 'GET /:id/data-model/parts', 'PUT /:id/data-model/parts', 'GET /:id/tests']) {
        assert.equal(answers.find((a) => a.route === route)?.code, 'no_longer_builder', route);
    }
    assert.equal((await api.call('GET', '/api/studio-apps/mine', { user: BUILDER })).body.apps.some((a) => a.id === appId), false, 'and the app is gone from their Studio list');
});
