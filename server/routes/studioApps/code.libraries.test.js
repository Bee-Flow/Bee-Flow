'use strict';
/**
 * The library pins on the build route and the step check of the code routes (./code.mts): the editor's
 * unsaved pins build against the app's own organisation only, an invalid pin is a 422, and the
 * TypeScript of a code step answers its TS codes and lines.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/code.libraries.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { makeSwaps } = require('../../testUtils/swaps');
const h = require('../../testUtils/routeHarness');

h.recordDb();
h.openGates();
const { pgliteCodeStore, timelineApp, TIMELINE_FILES } = require('../../appStudio/code/code.testkit.mts');
const { withSwitchCase, SWITCH_CASES, TEST_ORG_ID } = require('../../appStudio/featureSwitch.testkit.mts');
const { toolchain } = require('../../appStudio/code/typecheck.mts');
const { codeComponentsSwitch } = require('../../appStudio/codePolicy.mts');
const { _setCodeStore, _setOrgLibraryStore } = require('../../stores/studioAppCode/index.mts');
const studioAppStore = require('../../stores/studioAppStore.js');
const { codeRouter } = require('./code.mts');

const skip = 'error' in toolchain() && 'TypeScript 7 is not installed';
const ON = SWITCH_CASES.find((c) => c.on);
const swaps = makeSwaps();
const dispatch = h.dispatcher(codeRouter, { session: () => ({ isAuthenticated: true, user: { ...h.USER, id: 'u_owner', organizationId: TEST_ORG_ID } }) });
let kit;

before(async () => {
    kit = await pgliteCodeStore();
    _setCodeStore(kit.store);
    _setOrgLibraryStore(kit.libraries);
    swaps.swap(studioAppStore, 'getStudioApp', async (id) => (id === 'app_a' ? { id, userId: 'u_owner', organizationId: TEST_ORG_ID, definition: timelineApp() } : null));
    await kit.writeAll('app_a', { ...TIMELINE_FILES, 'lib/sum.ts': "import { vat } from '@org/finance';\nexport function total(xs: number[]): number { return vat(xs.reduce((a, b) => a + b, 0)); }\n" });
});
after(async () => { swaps.restore(); _setCodeStore(null); _setOrgLibraryStore(null); await kit.close(); });

async function release(orgId, files) {
    const lib = (await kit.libraries.getByName(orgId, 'finance')) || (await kit.libraries.create({ orgId, name: 'finance', title: '', userId: 'u' }));
    await kit.libraries.saveFiles({ orgId, id: lib.id, files, userId: 'u' });
    return (await kit.libraries.publish({ orgId, id: lib.id, note: '', userId: 'u' })).release.releaseHash;
}

test('the build takes the pins of the draft, and answers them in the pin the editor saves', { skip }, () => withSwitchCase(codeComponentsSwitch, ON, async () => {
    const hash = await release(TEST_ORG_ID, { 'index.ts': 'export function vat(n: number): number { return n * 1.21; }\n' });
    const without = await dispatch({ method: 'POST', url: '/app_a/code/build', body: {} });
    assert.equal(without.body.status, 'failed', 'an import of a library the app does not pin');
    const built = await dispatch({ method: 'POST', url: '/app_a/code/build', body: { libraries: { finance: hash } } });
    assert.equal(built.statusCode, 200, JSON.stringify(built.body));
    assert.equal(built.body.status, 'ok', JSON.stringify(built.body.diagnostics));
    assert.deepEqual(built.body.pin.libraries, { finance: hash });
    assert.ok(built.body.pin.bundle);
}));

test('the build state of a build made with other pins than the stored draft holds is not stale: moving a pin is not a change of the model', { skip }, () => withSwitchCase(codeComponentsSwitch, ON, async () => {
    const hash = await release(TEST_ORG_ID, { 'index.ts': 'export function vat(n: number): number { return n * 1.21; }\n' });
    const built = await dispatch({ method: 'POST', url: '/app_a/code/build', body: { libraries: { finance: hash } } });
    assert.equal(built.body.status, 'ok', JSON.stringify(built.body.diagnostics));
    const overview = await dispatch({ method: 'GET', url: `/app_a/code?build=${encodeURIComponent(built.body.buildId)}` });
    assert.equal(overview.body.build.buildId, built.body.buildId);
    assert.equal(overview.body.stale, false, 'the stored draft holds no pin, the build was made with one');
    assert.equal(overview.body.current, null);
}));

test('a release of another organisation builds nothing, and a malformed pin is refused', { skip }, () => withSwitchCase(codeComponentsSwitch, ON, async () => {
    const foreign = await release('org_elsewhere', { 'index.ts': 'export function vat(n: number): number { return n * 3; }\n' });
    const red = await dispatch({ method: 'POST', url: '/app_a/code/build', body: { libraries: { finance: foreign } } });
    assert.equal(red.body.status, 'failed');
    assert.equal(red.body.diagnostics[0].code, 'BF4002');
    assert.equal(red.body.pin.bundle, undefined, 'a red build pins no bundle');
    for (const libraries of [{ Bad: foreign }, { finance: 'nope' }]) {
        const refused = await dispatch({ method: 'POST', url: '/app_a/code/build', body: { libraries } });
        assert.equal(refused.statusCode, 422, JSON.stringify(libraries));
        assert.equal(refused.body.code, 'library_pin_invalid');
    }
}));

test('the step check answers the TS code and line of the TypeScript, whatever the switch of code components says', { skip }, async () => {
    const bad = await dispatch({ method: 'POST', url: '/app_a/code/check-step', body: { code: 'function main(inputs: any, ctx: StepContext): number {\n  return "a";\n}\n' } });
    assert.equal(bad.statusCode, 200);
    assert.equal(bad.body.ok, false);
    assert.deepEqual([bad.body.diagnostics[0].code, bad.body.diagnostics[0].line], ['TS2322', 2]);
    const good = await dispatch({ method: 'POST', url: '/app_a/code/check-step', body: { code: 'function main(inputs: any, ctx: StepContext) { return 1; }' } });
    assert.deepEqual(good.body, { ok: true, diagnostics: [] });
    assert.equal((await dispatch({ method: 'POST', url: '/app_a/code/check-step', body: { code: '' } })).statusCode, 400);
});
