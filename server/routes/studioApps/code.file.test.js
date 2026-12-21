'use strict';
/**
 * A person edits the code of an app by hand (routes/studioApps/code.mts): one file at a time,
 * compare-and-set on its version, within the byte budget, audited without its text; a build of
 * the working tree answers the pin the editor saves. Plus the broker's limits the browser gets.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/code.file.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const h = require('../../testUtils/routeHarness');

h.recordDb();
h.openGates();
const { makeSwaps } = require('../../testUtils/swaps');
const studioAppStore = require('../../stores/studioAppStore.js');
const audit = require('../../appStudio/publicationAudit.js');
const { _setCodeStore } = require('../../stores/studioAppCode/index.mts');
const { codeComponentsSwitch } = require('../../appStudio/codePolicy.mts');
const { withSwitchCase, SWITCH_CASES, TEST_ORG_ID } = require('../../appStudio/featureSwitch.testkit.mts');
const { codeRuntimeLimits } = require('../../appStudio/code/runtimeLimits.mts');
const { pgliteCodeStore, timelineApp } = require('../../appStudio/code/code.testkit.mts');
const { codeRouter } = require('./code.mts');

const OWNER = { ...h.USER, id: 'u_owner', organizationId: TEST_ORG_ID };
const dispatch = h.dispatcher(codeRouter, { session: () => ({ isAuthenticated: true, user: OWNER }) });
const ON = SWITCH_CASES.find((c) => c.on);
const OFF = SWITCH_CASES.find((c) => !c.on);
const PATH = 'lib%2Fsum.ts';
const BUILD = `sha256:${'b'.repeat(64)}`;
const swaps = makeSwaps();
const audits = [];
let kit;
const apps = {};

before(async () => {
    kit = await pgliteCodeStore();
    _setCodeStore(kit.store);
    Object.assign(apps, {
        app_a: { id: 'app_a', userId: 'u_owner', organizationId: TEST_ORG_ID, definition: timelineApp() },
        app_b: { id: 'app_b', userId: 'u_owner', organizationId: TEST_ORG_ID, definition: { ...timelineApp(), code: { build: BUILD } } },
    });
    swaps.swap(studioAppStore, 'getStudioApp', async (id) => apps[id] ?? null);
    swaps.swap(audit, 'auditCodeFile', async (e) => { audits.push(e); });
});
after(async () => { swaps.restore(); _setCodeStore(null); await kit.close(); });

const put = (body, path = PATH) => dispatch({ method: 'PUT', url: `/app_a/code/file?path=${path}`, body });

test('a file is written compare-and-set: create once, replace the version you read, 409 with the version there now otherwise', () => withSwitchCase(codeComponentsSwitch, ON, async () => {
    const created = await put({ text: 'export const a = 1;\n', expectedVersion: 0 });
    assert.equal(created.statusCode, 200, JSON.stringify(created.body));
    assert.equal(created.body.version, 1);
    assert.equal((await put({ text: 'export const a = 2;\n', expectedVersion: 0 })).statusCode, 409, 'create only');
    const replaced = await put({ text: 'export const a = 2;\n', expectedVersion: 1 });
    assert.equal(replaced.body.version, 2);
    const stale = await put({ text: 'export const a = 3;\n', expectedVersion: 1 });
    assert.equal(stale.statusCode, 409);
    assert.equal(stale.body.code, 'code_file_conflict');
    assert.equal(stale.body.current, 2);

    const row = audits.at(-1);
    assert.deepEqual([row.path, row.change, row.fileVersion, row.origin], ['lib/sum.ts', 'written', 2, 'person']);
    assert.ok(!JSON.stringify(audits).includes('export const'), 'the audit never holds the text');

    assert.equal((await put({ text: 'x', expectedVersion: 0 }, 'tsconfig.json')).statusCode, 422, 'a name the build writes itself');
    const reserved = await put({ text: 'x', expectedVersion: 0 }, 'lib/__check.ts');
    assert.equal(reserved.statusCode, 422);
    assert.equal(reserved.body.details?.reason, 'reserved', 'the rule it broke, for the screen to say');
    const gone = await dispatch({ method: 'DELETE', url: `/app_a/code/file?path=${PATH}`, body: { expectedVersion: 1 } });
    assert.equal(gone.statusCode, 409, 'deleting a version that moved on');
    assert.equal((await dispatch({ method: 'DELETE', url: `/app_a/code/file?path=${PATH}`, body: { expectedVersion: 2 } })).body.deleted, true);
    assert.equal(audits.at(-1).change, 'deleted');
}));

test('the byte budget holds a hand edit too; another person\'s app is a 404; the switch off refuses with its sentence', async () => {
    await withSwitchCase(codeComponentsSwitch, ON, async () => {
        process.env.STUDIO_APP_CODE_BYTES = '8';
        try {
            const over = await put({ text: 'export const big = 1;\n', expectedVersion: 0 });
            assert.equal(over.statusCode, 422);
            assert.match(over.body.error, /STUDIO_APP_CODE_BYTES/);
            assert.equal(over.body.details?.reason, 'budget');
        } finally {
            delete process.env.STUDIO_APP_CODE_BYTES;
        }
        const other = await dispatch({ method: 'PUT', url: `/app_x/code/file?path=${PATH}`, body: { text: 'x', expectedVersion: 0 } });
        assert.equal(other.statusCode, 404);
    });
    await withSwitchCase(codeComponentsSwitch, OFF, async () => {
        const off = await put({ text: 'export {};\n', expectedVersion: 0 });
        assert.equal(off.statusCode, 409);
        assert.equal(off.body.code, 'code_off');
    });
});

test('the app page reports failures of its code components; only a declared component of a build the caller may load counts, once a minute per person', async () => {
    const { codeErrorCounter } = require('../../appStudio/code/errorCounter.mts');
    const report = (id, errors) => dispatch({ method: 'POST', url: `/${id}/code/errors`, body: { errors } });
    const render = { component: 'OrderTimeline', buildId: BUILD, kind: 'render' };
    const ok = await report('app_b', [
        render, render, render,
        { component: 'OrderTimeline', buildId: `sha256:${'c'.repeat(64)}`, kind: 'render' },
        { component: 'OrderTimeline', buildId: null, kind: 'load' },
        { component: 'MadeUpName', buildId: BUILD, kind: 'load' },
    ]);
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.recorded, 3, 'a build the app does not pin, or a component it does not declare, is not counted');
    assert.deepEqual(codeErrorCounter().counts('app_b'), [{ component: 'OrderTimeline', buildId: BUILD, kind: 'render', count: 1 }], 'the same person, the same minute: one error');
    assert.equal((await report('app_x', [{ component: 'OrderTimeline', buildId: BUILD, kind: 'render' }])).statusCode, 404);
    assert.equal((await report('app_b', [{ component: 'OrderTimeline', buildId: BUILD, kind: 'stack trace' }])).statusCode, 400, 'a class, never a message');
});

test('the broker limits come from env, 0 = unlimited', () => {
    assert.deepEqual(codeRuntimeLimits(), { maxInBytes: 262144, maxOutBytes: 1048576, callsPerSecond: 20, callsInFlight: 8, queryPageRows: 1000 });
    process.env.STUDIO_APP_CODE_CALLS_PER_SECOND = '0';
    try {
        assert.equal(codeRuntimeLimits().callsPerSecond, 0);
    } finally {
        delete process.env.STUDIO_APP_CODE_CALLS_PER_SECOND;
    }
});

test('the overview answers the build the editor asks for, says when it is stale and offers the current one; the owner loads any green build', () => withSwitchCase(codeComponentsSwitch, ON, async () => {
    const dataStore = require('../../stores/studioAppDataStore');
    const { expectedBuildId } = require('../../appStudio/code/buildWorker.mts');
    const { ORDERS_MODEL } = require('../../appStudio/code/code.testkit.mts');
    swaps.swap(dataStore, 'getDataModel', async () => ({ model: ORDERS_MODEL }));
    const tree = `sha256:${'7'.repeat(64)}`;
    const bundle = await kit.store.putBlob(TEST_ORG_ID, 'app_a', 'module.exports = {};');
    const row = (buildId, status, artifacts = {}) => ({ buildId, treeHash: tree, status, diagnostics: [], artifacts, sourcemaps: {}, imports: {}, toolchain: 't', createdBy: 'u_owner' });
    const older = `sha256:${'8'.repeat(64)}`;
    await kit.store.saveBuild('app_a', row(older, 'failed'));

    // A build the draft pins but that was never saved: the panel shows it, not the stored pin's.
    const asked = await dispatch({ method: 'GET', url: `/app_a/code?build=${older}` });
    assert.equal(asked.statusCode, 200, JSON.stringify(asked.body));
    assert.deepEqual([asked.body.build.buildId, asked.body.build.status, asked.body.stale, asked.body.current], [older, 'failed', true, null], 'made for another model: stale, and nothing current yet');

    const now = expectedBuildId({ ...apps.app_a.definition, code: { tree } }, ORDERS_MODEL);
    await kit.store.saveBuild('app_a', row(now, 'ok', { bundle }));
    const offered = await dispatch({ method: 'GET', url: `/app_a/code?build=${older}` });
    assert.equal(offered.body.current.buildId, now);
    assert.deepEqual([offered.body.current.pin.build, offered.body.current.pin.tree, offered.body.current.pin.bundle], [now, tree, bundle], 'the pin a draft takes');
    const fresh = await dispatch({ method: 'GET', url: `/app_a/code?build=${now}` });
    assert.deepEqual([fresh.body.stale, fresh.body.current], [false, null]);
    assert.equal((await dispatch({ method: 'GET', url: '/app_a/code?build=nope' })).statusCode, 400);

    const art = await dispatch({ method: 'GET', url: `/app_a/code/artifacts/${bundle.slice('sha256:'.length)}` });
    assert.equal(art.statusCode, 200, 'a green build the draft pins before it is saved draws at once');
}));

test('a draft pin whose build is gone answers the stored pin as the one to take over, never "not built"', () => withSwitchCase(codeComponentsSwitch, ON, async () => {
    const dataStore = require('../../stores/studioAppDataStore');
    const { expectedBuildId } = require('../../appStudio/code/buildWorker.mts');
    const { ORDERS_MODEL } = require('../../appStudio/code/code.testkit.mts');
    swaps.swap(dataStore, 'getDataModel', async () => ({ model: ORDERS_MODEL }));
    const tree = `sha256:${'5'.repeat(64)}`;
    const def = timelineApp();
    const stored = expectedBuildId({ ...def, code: { tree } }, ORDERS_MODEL);
    await kit.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_c', 'u_owner')");
    const bundle = await kit.store.putBlob(TEST_ORG_ID, 'app_c', 'module.exports = {};');
    await kit.store.saveBuild('app_c', { buildId: stored, treeHash: tree, status: 'ok', diagnostics: [], artifacts: { bundle }, sourcemaps: {}, imports: {}, toolchain: 't', createdBy: 'u_owner' });
    const pin = { tree, build: stored, schema: `sha256:${'6'.repeat(64)}`, bundle };
    apps.app_c = { id: 'app_c', userId: 'u_owner', organizationId: TEST_ORG_ID, definition: { ...def, code: { off: 'kept out', ...pin } } };

    const pruned = `sha256:${'4'.repeat(64)}`;
    const out = await dispatch({ method: 'GET', url: `/app_c/code?build=${pruned}` });
    assert.equal(out.statusCode, 200, JSON.stringify(out.body));
    assert.deepEqual([out.body.build, out.body.stale, out.body.current.buildId, out.body.current.pin], [null, true, stored, pin]);
    const same = await dispatch({ method: 'GET', url: `/app_c/code?build=${stored}` });
    assert.deepEqual([same.body.build.buildId, same.body.stale, same.body.current], [stored, false, null], 'the stored pin itself is current');
}));

test('only the pinned bundle reaches a viewer and only intact green bundles reach the owner', () => withSwitchCase(codeComponentsSwitch, ON, async () => {
    const viewer = h.dispatcher(codeRouter, { session: () => ({ isAuthenticated: true, user: { ...OWNER, id: 'viewer' } }) });
    const blob = (content) => kit.store.putBlob(TEST_ORG_ID, 'app_b', content);
    const get = async (send, digest) => (await send({ method: 'GET', url: '/app_b/code/artifacts/' + digest.slice(7) })).statusCode;
    const save = async (hash, text, status) => {
        const bundle = await blob(text);
        const manifest = await blob(JSON.stringify({ bundle }));
        const build = 'sha256:' + hash.repeat(64);
        await kit.store.saveBuild('app_b', {
            buildId: build, treeHash: BUILD, status, artifacts: { bundle, manifest },
            diagnostics: [], sourcemaps: {}, imports: {}, toolchain: 't', createdBy: 'u_owner',
        });
        return { build, bundle, manifest };
    };
    const published = await save('1', 'module.exports = { v: 1 };', 'ok');
    const preview = await save('2', 'module.exports = { v: 2 };', 'ok');
    const failed = await save('3', 'module.exports = { v: 3 };', 'failed');
    const app = apps.app_b;
    app.isPublished = true;
    app.publishedDefinition = { code: { build: published.build, bundle: published.bundle } };
    let allowed = true;
    swaps.swap(studioAppStore, 'canReadStudioAppAsync', async () => allowed);
    assert.equal(await get(dispatch, preview.bundle), 200, 'immediate owner preview before saving');
    assert.equal(await get(dispatch, failed.bundle), 404, 'never serve an unsuccessful build');
    assert.equal(await get(dispatch, published.manifest), 404, 'never serve metadata through the frame URL');
    assert.equal(await get(viewer, published.bundle), 200);
    assert.equal(await get(viewer, preview.bundle), 404);
    assert.equal(await get(viewer, published.manifest), 404);
    allowed = false;
    assert.equal(await get(viewer, published.bundle), 404, 'outside the audience');
    allowed = true;
    app.isPublished = false;
    assert.equal(await get(viewer, published.bundle), 404);
    app.isPublished = true;
    app.publishedDefinition.code.bundle = preview.bundle;
    assert.equal(await get(viewer, published.bundle), 404, 'the pin must agree with the stored build');
    assert.equal(await get(viewer, preview.bundle), 404);
    app.publishedDefinition.code.bundle = published.bundle;
    await kit.query('UPDATE studio_app_code_blobs SET content = $1 WHERE app_id = $2 AND sha256 = $3', [Buffer.from('damaged'), 'app_b', published.bundle]);
    assert.equal(await get(dispatch, published.bundle), 404);
    assert.equal(await get(viewer, published.bundle), 404);
}));
