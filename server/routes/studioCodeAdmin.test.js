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
const { buildAppCode } = require('../appStudio/code/buildWorker.mts');
const { toolchain } = require('../appStudio/code/typecheck.mts');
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
let kit;

before(async () => {
    kit = await pgliteCodeStore();
    swaps.swap(configStore, 'getConfig', async (k) => config.get(k) ?? null);
    swaps.swap(configStore, 'setConfig', async (k, v) => { config.set(k, v); });
    swaps.swap(audit, 'auditVendor', async (e) => { audits.push(e); });
});
after(async () => { swaps.restore(); await kit.close(); });
beforeEach(() => { config.clear(); vendors._resetVendorSettings(); delete process.env.STUDIO_APP_CODE_VENDORS_OFF; });

test('only the administrator of the installation reads or changes the switches', async () => {
    assert.equal((await call('u_member', 'GET', '/vendors')).statusCode, 403);
    assert.equal((await call('u_member', 'PUT', '/vendors', { name: RV, off: true })).statusCode, 403);
    const list = await call('u_root', 'GET', '/vendors');
    assert.equal(list.statusCode, 200);
    assert.deepEqual(list.body.vendors.map((v) => v.name), ['zod', 'date-fns', RV, 'recharts'], 'the fixed package: no library beyond these');
    assert.equal((await call('u_root', 'PUT', '/vendors', { name: 'lodash', off: true })).statusCode, 400, 'there is no free npm');
    assert.equal((await call('u_root', 'PUT', '/vendors', { name: RV, off: 'yes' })).statusCode, 400);
});

test('turning a library off is kept, audited, and turned back on', async () => {
    const off = await call('u_root', 'PUT', '/vendors', { name: RV, off: true });
    assert.equal(off.statusCode, 200);
    assert.equal(off.body.vendors.find((v) => v.name === RV).off, 'instance');
    assert.deepEqual(JSON.parse(config.get('studio_code_vendors_off')), [RV]);
    assert.deepEqual(audits.at(-1), { actorId: 'u_root', name: RV, off: true });
    assert.ok(vendors.vendorsOff().has(RV));
    const on = await call('u_root', 'PUT', '/vendors', { name: RV, off: false });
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
});

test('the build refuses the import of a library the administrator turned off, and offers it again once on', { skip: 'error' in toolchain() && 'TypeScript 7 is not installed' }, async () => {
    await kit.writeAll('app_a', { ...TIMELINE_FILES, 'lib/sum.ts': `import { useVirtualizer } from '${RV}';\nexport const total = (xs: number[]): number => (useVirtualizer ? xs.length : 0);\n` });
    const build = () => buildAppCode({ appId: 'app_a', orgId: 'org_a', def: timelineApp(), dataModel: ORDERS_MODEL, userId: 'u', store: kit.store, libraryStore: kit.libraries });
    // The library is offered only where its declarations are installed: the other half of the test needs that.
    const installed = vendors.vendorProblem(vendors.VENDORS.find((v) => v.name === RV)) === null;
    const before = await build();
    if (installed) assert.equal(before.status, 'ok', JSON.stringify(before.diagnostics));
    await call('u_root', 'PUT', '/vendors', { name: RV, off: true });
    await kit.writeAll('app_a', { 'lib/extra.ts': 'export const e = 1;\n' }); // another tree: not the stored build of before
    const refused = await build();
    assert.equal(refused.status, 'failed');
    // Where the declarations are not installed the library is not offered either way (and the build id does not move).
    assert.match(vendors.unavailableVendorSentence(RV), /@tanstack\/react-virtual is turned off on this server by its administrator/);
    assert.match(JSON.stringify(refused.diagnostics), /@tanstack\/react-virtual is turned off on this server by its administrator/);
    await call('u_root', 'PUT', '/vendors', { name: RV, off: false });
    if (installed) {
        const again = await build();
        assert.notEqual(refused.buildId, again.buildId, 'the frame modules are part of the build id, so a pinned build goes stale');
        assert.doesNotMatch(JSON.stringify(again.diagnostics), /turned off/);
    }
});
