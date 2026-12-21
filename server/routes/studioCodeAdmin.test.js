'use strict';
/**
 * The administrator's switches of the fixed package of app code (./studioCodeAdmin.mts,
 * appStudio/code/vendorPackage.mts): only the administrator of the installation reads or changes them,
 * a library that is off is refused by the build with a sentence, and an env value stays off.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioCodeAdmin.test.js
 */

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const h = require('../testUtils/routeHarness');
const { makeSwaps } = require('../testUtils/swaps');
const configStore = require('../stores/configStore');
const audit = require('../appStudio/publicationAudit.js');
const { makeVendorAdminRouter } = require('./studioCodeAdmin.mts');
const vendors = require('../appStudio/code/vendorPackage.mts');
const { buildAppCode, pinOf, trialTypecheck } = require('../appStudio/code/buildWorker.mts');
const { readProjectBundle } = require('../stores/studioAppCode/treeContent.mts');
const { codeBuildRefusal, retainedCodeMatches } = require('../appStudio/code/publishGate.mts');
const { projectPolicyOf } = require('../appStudio/goLive/release.mts');
const { timelineApp, ORDERS_MODEL, TIMELINE_FILES, pgliteCodeStore } = require('../appStudio/code/code.testkit.mts');

const swaps = makeSwaps();
const config = new Map();
const audits = [];
const ADMIN = new Set(['u_root']);
const gate = (req, _res, next) => (req.session?.user ? next() : next(Object.assign(new Error('Sign in'), { status: 401 })));
const superAdmin = (req, _res, next) => (ADMIN.has(req.session.user.id) ? next() : next(Object.assign(new Error('Not allowed'), { status: 403 })));
const dispatch = h.dispatcher(makeVendorAdminRouter({ requireAuth: gate, requireSuperAdmin: superAdmin }));
const call = (id, method, url, body) => dispatch({ method, url, body, session: { user: { id } } });
const RV = '@tanstack/react-virtual';
const KEY = vendors.VENDOR_CONFIG_KEY;
const OLD = 'sha256:' + '0'.repeat(64);
let kit;

before(async () => {
    kit = await pgliteCodeStore();
    swaps.swap(configStore, 'getConfigFresh', async (k) => structuredClone(config.get(k) ?? null));
    swaps.swap(configStore, 'mutateConfig', async (k, change) => {
        const next = change(structuredClone(config.get(k) ?? null));
        config.set(k, structuredClone(next));
        return next;
    });
    swaps.swap(audit, 'auditVendor', async (e) => { audits.push(e); });
});
after(async () => { swaps.restore(); await kit.close(); });
beforeEach(() => {
    config.clear();
    audits.length = 0;
    vendors._resetVendorSettings();
    delete process.env.STUDIO_APP_CODE_VENDORS_OFF;
});

const get = async name => (await call('u_root', 'GET', '/vendors')).body.vendors.find(v => v.name === name);
const put = body => call('u_root', 'PUT', '/vendors', body);
const probe = body => call('u_root', 'POST', '/vendors/test', body);
const build = (def = timelineApp()) => buildAppCode({
    appId: 'app_a', orgId: 'org_a', def, dataModel: ORDERS_MODEL,
    userId: 'u', store: kit.store, libraryStore: kit.libraries,
});
async function check(name) {
    const { release } = await get(name);
    const result = await probe({ name, revision: release.revision });
    assert.equal(result.statusCode, 200, JSON.stringify(result.body));
    const checked = result.body.vendors.find(v => v.name === name).check;
    assert.equal(checked.stage, 'passed', JSON.stringify(checked));
    assert.equal(checked.ok, true);
    assert.equal(checked.revision, release.revision);
    assert.match(checked.toolchain, /^typescript-7\..*\+vite-8\./);
    assert.match(checked.bundle, /^sha256:/);
    return { name, off: false, revision: release.revision, checkId: checked.id };
}

test('only the administrator of the installation reads or changes the switches', async () => {
    assert.equal((await call('u_member', 'GET', '/vendors')).statusCode, 403);
    assert.equal((await call('u_member', 'PUT', '/vendors', { name: RV, off: true })).statusCode, 403);
    assert.equal((await call('u_member', 'POST', '/vendors/test', { name: RV, revision: OLD })).statusCode, 403);
    assert.equal((await probe({ name: 'lodash', revision: OLD })).statusCode, 400);
    assert.equal((await probe({ name: RV, revision: OLD, source: 'not accepted' })).statusCode, 400);
    assert.equal((await probe({ name: RV, revision: OLD })).statusCode, 409);
    assert.equal((await get('recharts')).release, null);
    assert.equal((await probe({ name: 'recharts', revision: OLD })).statusCode, 409);
    const list = await call('u_root', 'GET', '/vendors');
    assert.equal(list.statusCode, 200);
    assert.deepEqual(list.body.vendors.map((v) => v.name), ['zod', 'date-fns', 'decimal.js', RV, 'recharts'], 'the fixed package: no library beyond these');
    assert.equal((await call('u_root', 'PUT', '/vendors', { name: 'lodash', off: true })).statusCode, 400, 'there is no free npm');
    assert.equal((await call('u_root', 'PUT', '/vendors', { name: RV, off: 'yes' })).statusCode, 400);
});

test('turning a library off is kept, audited, and turned back on', async () => {
    const off = await call('u_root', 'PUT', '/vendors', { name: RV, off: true });
    assert.equal(off.statusCode, 200);
    assert.equal(off.body.vendors.find((v) => v.name === RV).off, 'instance');
    assert.equal(config.get(KEY).entries[RV].off, true);
    const action = audits.at(-1);
    assert.equal(action.actorId, 'u_root');
    assert.equal(action.action, 'revoke');
    assert.equal(action.name, RV);
    assert.equal(action.off, true);
    assert.ok(vendors.vendorsOff().has(RV));
    assert.equal((await put({ name: RV, off: false })).statusCode, 409);
    const grant = await check(RV);
    assert.equal(audits.at(-1).passed, true);
    assert.equal(audits.at(-1).action, 'test');
    assert.equal((await get(RV)).offered, false);
    const on = await put(grant);
    assert.equal(audits.at(-1).revision, grant.revision);
    assert.equal(audits.at(-1).action, 'approve');
    assert.equal(on.body.vendors.find((v) => v.name === RV).off, null);
    assert.equal(vendors.vendorsOff().has(RV), false);
});

test('a library that the env value turns off stays off in the screen', async () => {
    process.env.STUDIO_APP_CODE_VENDORS_OFF = 'zod';
    const list = await call('u_root', 'GET', '/vendors');
    assert.equal(list.body.vendors.find((v) => v.name === 'zod').off, 'env');
    const on = await call('u_root', 'PUT', '/vendors', { name: 'zod', off: false });
    assert.equal(on.statusCode, 409);
    assert.equal(on.body.code, 'vendor_off_by_env');
    assert.equal((await probe({ name: 'zod', revision: (await get('zod')).release.revision })).statusCode, 409);
});

test('the build refuses a revoked package until a fresh successful check and approval', async () => {
    await kit.writeAll('app_a', { ...TIMELINE_FILES, 'lib/sum.ts': `import { useVirtualizer } from '${RV}';\nexport const total = (xs: number[]): number => (typeof useVirtualizer === "function" ? xs.length : 0);\n` });
    const before = await build();
    assert.equal(before.status, 'ok', JSON.stringify(before.diagnostics));
    await call('u_root', 'PUT', '/vendors', { name: RV, off: true });
    const refused = await build();
    assert.equal(refused.status, 'failed');
    assert.match(vendors.unavailableVendorSentence(RV), /@tanstack\/react-virtual is turned off on this server by its administrator/);
    assert.match(JSON.stringify(refused.diagnostics), /@tanstack\/react-virtual is turned off on this server by its administrator/);
    const grant = await check(RV);
    assert.equal((await put(grant)).statusCode, 200);
    const again = await build();
    assert.notEqual(refused.buildId, again.buildId);
    assert.equal(again.buildId, before.buildId);
    assert.equal(again.status, 'ok');
    await put({ name: RV, off: true });
    assert.equal((await put(grant)).statusCode, 409);
});

test('an installed candidate stays unavailable through testing, is bundled on approval and is blocked on revocation', async () => {
    const name = 'date-fns';
    const candidate = await get(name);
    assert.equal(candidate.offered, false);
    assert.equal(candidate.release.version, require('../package.json').dependencies[name]);
    assert.match(candidate.release.integrity, /^sha512-/);
    assert.equal(candidate.release.license, 'MIT');
    assert.equal(candidate.release.mode, 'bundle');
    const grant = await check(name);
    assert.ok(!vendors.frameModules().includes(name));
    await kit.writeAll('app_a', {
        ...TIMELINE_FILES,
        'lib/sum.ts': 'import { addDays } from "date-fns"; export const total = (xs: number[]) => addDays(new Date(2026,1,1), xs.length).getDate();',
    });
    const blocked = await build();
    assert.equal(blocked.status, 'failed');
    assert.match(JSON.stringify(blocked.diagnostics), /needs administrator approval/);
    assert.equal((await put(grant)).statusCode, 200);
    const built = await build();
    assert.equal(built.status, 'ok', JSON.stringify(built.diagnostics));
    const appId = 'app_a';
    const { store } = kit;
    const row = await store.getBuild(appId, built.buildId);
    const { bundle, manifest } = row.artifacts;
    const index = JSON.parse((await store.getBlob(appId, manifest)).toString());
    assert.equal(index.dependencies[name], candidate.release.version);
    assert.equal(index.revisions[name], grant.revision);
    const def = timelineApp([], { code: { tree: built.treeHash, build: built.buildId, bundle } });
    const locked = { appId, ownerId: 'u_owner', def, dataModel: ORDERS_MODEL, store };
    const mayRestore = () => retainedCodeMatches(locked, vendors.frameModules(), ORDERS_MODEL);
    assert.equal(await mayRestore(), true);
    const changed = { ...index, revisions: { ...index.revisions, [name]: OLD } };
    const digest = await store.putBlob('org_a', appId, JSON.stringify(changed));
    const old = { ...row, artifacts: { ...row.artifacts, manifest: digest } };
    const previous = { ...locked, store: { ...store, getBuild: async () => old } };
    assert.equal(await retainedCodeMatches(previous, vendors.frameModules(), ORDERS_MODEL), false);
    const published = await readProjectBundle(store, appId, row, bundle);
    assert.ok(published);
    const policy = () => projectPolicyOf({ [KEY]: config.get(KEY) }, 'org_a');
    const allowed = policy();
    assert.equal((await put({ name, off: true, revision: grant.revision })).statusCode, 200);
    assert.equal((await build()).status, 'failed');
    assert.equal(await mayRestore(), false);
    assert.deepEqual(await readProjectBundle(store, appId, row, bundle), published);
    assert.equal((await put(await check(name))).statusCode, 200);
    assert.equal(policy().toolchain, allowed.toolchain);
    assert.notEqual(policy().permissions[name], allowed.permissions[name], 'release evidence must be renewed after revocation');
    assert.equal(await mayRestore(), true);
    const saved = config.get(KEY);
    config.set(KEY, 'malformed');
    await vendors.refreshVendorSettings(true);
    assert.ok(!vendors.frameModules().includes(name));
    config.set(KEY, saved);
    await vendors.refreshVendorSettings(true);
    assert.ok(vendors.frameModules().includes(name));
});

test('decimal.js works for typed business calculations only after the administrator tests and approves it', async () => {
    const name = 'decimal.js';
    const candidate = await get(name);
    assert.equal(candidate.offered, false);
    assert.equal(candidate.release.version, require('../package.json').dependencies[name]);
    assert.deepEqual(candidate.release.dependencies, []);
    assert.equal((await put({ name, off: false, revision: candidate.release.revision })).statusCode, 409);
    await kit.writeAll('app_a', {
        ...TIMELINE_FILES,
        'lib/sum.ts': `import Decimal from 'decimal.js';
            export const total = (xs: number[]) => xs.reduce((sum, n) => sum.plus(n), new Decimal(0)).toFixed(2);`,
    });
    const grant = await check(name);
    const blocked = await build();
    assert.equal(blocked.status, 'failed');
    assert.match(JSON.stringify(blocked.diagnostics), /needs administrator approval/);
    assert.equal((await put(grant)).statusCode, 200);
    const built = await build();
    assert.equal(built.status, 'ok', JSON.stringify(built.diagnostics));
    assert.ok(built.imports['lib/sum.ts'].includes(name));
    const input = {
        appId: 'app_a', ownerId: 'u', store: kit.store, localeOf: async () => 'en',
        def: timelineApp([], { code: pinOf(built) }), dataModel: ORDERS_MODEL,
    };
    assert.equal(await codeBuildRefusal(input), null);
    assert.equal((await put({ name, off: true, revision: grant.revision })).statusCode, 200);
    assert.equal((await codeBuildRefusal(input)).body.code, 'code.build_stale');
    assert.equal((await build()).status, 'failed');
});

test('legacy decisions survive upgrades, and a previous package or compiler cannot supply the evidence for an update', async () => {
    const name = 'zod';
    config.set(KEY, JSON.stringify([RV]));
    assert.equal((await get(RV)).offered, false);
    const grant = await check(name);
    assert.equal((await get(RV)).off, 'instance');
    const state = config.get(KEY);
    state.entries[name].approved = { revision: OLD, version: '4.0.0' };
    state.entries[name].check.toolchain = 'outdated';
    assert.equal((await get(name)).offered, false);
    assert.equal((await get(name)).check, null);
    assert.equal((await put(grant)).statusCode, 409);
    const current = await check(name);
    assert.equal((await put(grant)).statusCode, 409);
    assert.equal((await put({ ...current, revision: OLD })).statusCode, 409);
    assert.equal((await put(current)).statusCode, 200);
    const active = await get(name);
    assert.equal(active.previous.revision, current.revision);
    assert.equal(active.offered, true);
    assert.equal((await get(RV)).offered, false);
});

test('a failed compiler check records the stage and grants no permission', async () => {
    const name = 'date-fns';
    const { revision } = (await get(name)).release;
    const previous = process.env.STUDIO_APP_CODE_BUILD_MS;
    try {
        process.env.STUDIO_APP_CODE_BUILD_MS = '1';
        assert.equal((await probe({ name, revision })).statusCode, 200);
    } finally {
        if (previous === undefined) delete process.env.STUDIO_APP_CODE_BUILD_MS;
        else process.env.STUDIO_APP_CODE_BUILD_MS = previous;
    }
    const result = await get(name);
    assert.equal(result.check.ok, false);
    assert.equal(result.check.stage, 'compiler');
    assert.equal((await put({ name, revision, off: false, checkId: result.check.id })).statusCode, 409);
    assert.equal((await get(name)).offered, false);
});

test('approving a bundled package adds no code to a project without that import', async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    const def = timelineApp();
    // This project's types depend on the table, unlike the default fixed fields in the fixture.
    def.codeComponents.OrderTimeline.props.orders.shape = { table: 'tbl_orders' };
    const before = await build(def);
    assert.equal(before.status, 'ok', JSON.stringify(before.diagnostics));
    def.code = pinOf(before);
    const input = { appId: 'app_a', ownerId: 'u', store: kit.store, def, dataModel: ORDERS_MODEL, localeOf: async () => 'en' };
    assert.equal((await put(await check('date-fns'))).statusCode, 200);
    assert.equal(await codeBuildRefusal(input), null, 'the existing project remains eligible for publication');
    assert.equal((await trialTypecheck(input)).changed, false);
    assert.equal((await codeBuildRefusal({ ...input, dataModel: {} })).body.code, 'code.build_stale');
    const invalid = { ...input, store: { ...kit.store, getBlob: async () => null } };
    assert.equal((await codeBuildRefusal(invalid)).body.code, 'code.build_stale');
    const after = await build(def);
    assert.equal(after.status, 'ok');
    assert.notEqual(after.buildId, before.buildId, 'the allowed compiler inputs changed');
    assert.equal(after.bundle, before.bundle, 'the shipped JavaScript and CSS remain byte identical');
});

test('a concurrent revocation wins over a check that started before the settings lock', async t => {
    const name = 'date-fns';
    const { revision } = (await get(name)).release;
    const mutate = configStore.mutateConfig;
    t.mock.method(configStore, 'mutateConfig', async (key, change) => {
        config.set(KEY, { version: 1, entries: { [name]: { off: true, epoch: 'revoked' } } });
        return mutate(key, change);
    });
    const result = await probe({ name, revision });
    assert.equal(result.statusCode, 409);
    assert.equal(result.body.code, 'vendor_changed');
    assert.equal((await get(name)).off, 'instance');
    assert.equal((await get(name)).check, null);
});
