'use strict';
/**
 * The code libraries of an organisation (./orgLibraries.mts, stores/studioAppCode/orgLibraries.mts)
 * and what the build does with them: a release is immutable and named by its content, an app pins
 * one, a new release changes nothing until the pin moves, only the app's own organisation is read,
 * a library adds no component, and a library file reaches only its own files, the frame's modules
 * and the libraries the app pins.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/orgLibraries.test.js
 */

const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { buildAppCode, expectedBuildId } = require('./buildWorker.mts');
const { buildAndPin, codeFileProblem } = require('./codeTree.mts');
const { toolchain } = require('./typecheck.mts');
const { importProblem } = require('../../shared/appCode/build.mjs');
const { canonLibraryPins, isLibraryName, libraryFileRefusal, libraryFilesFrom, libraryPinsOf } = require('./orgLibraries.mts');
const { releaseHashOf } = require('../../stores/studioAppCode/orgLibraries.mts');
const { _resetVendorSettings } = require('./vendorPackage.mts');
const { timelineApp, ORDERS_MODEL, TIMELINE_FILES, pgliteCodeStore } = require('./code.testkit.mts');

const haveTsc = !('error' in toolchain());
const skip = !haveTsc && 'TypeScript 7 is not installed';
let kit;
before(async () => { kit = await pgliteCodeStore(); });
after(async () => { await kit.close(); });
beforeEach(() => _resetVendorSettings());
afterEach(() => { delete process.env.STUDIO_APP_CODE_VENDORS_OFF; });

const FINANCE = { 'index.ts': "export { vat } from './rates';\n", 'rates.ts': 'export const RATE = 21;\nexport function vat(n: number): number { return Math.round(n * RATE) / 100; }\n' };

async function release(orgId, name, files) {
    const lib = (await kit.libraries.getByName(orgId, name)) || (await kit.libraries.create({ orgId, name, title: name, userId: 'u_owner' }));
    await kit.libraries.saveFiles({ orgId, id: lib.id, files, userId: 'u_owner' });
    return (await kit.libraries.publish({ orgId, id: lib.id, note: '', userId: 'u_owner' })).release;
}

const PLAIN = 'export function withVat(n: number): number { return n; }\n';
const usingFinance = () => `import { vat } from '@org/finance';\nexport function withVat(n: number): number { return n + vat(n); }\n`;
const withLibraries = (libraries) => { const def = timelineApp(); def.code = { libraries }; return def; };
const build = (def, orgId = 'org_a') => buildAppCode({ appId: 'app_a', orgId, def, dataModel: ORDERS_MODEL, userId: 'u_owner', store: kit.store, libraryStore: kit.libraries });

/** The timeline component, whose lib/sum.ts reaches lib/money.ts (so the bundle holds it), on a tree with nothing else. */
async function writeTree(extra = {}) {
    for (const f of await kit.store.listFiles('app_a')) await kit.store.deleteFile('app_a', f.path);
    await kit.writeAll('app_a', {
        ...TIMELINE_FILES,
        'lib/sum.ts': "import { withVat } from './money';\nexport function total(xs: number[]): number { return withVat(xs.reduce((a, b) => a + b, 0)); }\n",
        'lib/money.ts': usingFinance(),
        ...extra,
    });
}

test('a library name, a file and a pin follow the rules of the product', () => {
    assert.ok(isLibraryName('finance') && isLibraryName('legal-forms'));
    for (const bad of ['', 'F', 'Finance', '1abc', 'a_b', 'a/b', 'ab-', '-ab', 'x'.repeat(41), 7]) assert.equal(isLibraryName(bad), false, String(bad));
    assert.equal(libraryFileRefusal('rates.ts', 'x'), null);
    for (const path of ['rates.js', '../x.ts', '/x.ts', 'a b.ts', '__lib/x.ts', 'sub/__check.ts', 'tsconfig.json']) assert.ok(libraryFileRefusal(path, 'x'), path);
    assert.ok(codeFileProblem('__lib/finance/x.ts', 'x'), 'a file of an app can never take the folder of a library');
    assert.deepEqual(libraryFilesFrom([{ path: 'a.ts', text: 'x' }, { path: 'a.ts', text: 'y' }]), { error: '"a.ts" came twice.' });
    const pushed = [];
    const hash = `sha256:${'a'.repeat(64)}`;
    assert.deepEqual(canonLibraryPins(JSON.parse(`{"finance":"${hash}","Bad":"${hash}","other":"nope","__proto__":"${hash}"}`), (c) => pushed.push(c)), { finance: hash });
    assert.equal(pushed.length, 3);
    assert.deepEqual(libraryPinsOf({ code: { libraries: { finance: hash } } }), { finance: hash });
    assert.deepEqual(libraryPinsOf({}), {});
});

test('a release is named by its content and never changes; another organisation cannot read it', async () => {
    const one = await release('org_a', 'shared', { 'index.ts': 'export const a = 1;\n' });
    assert.equal(one.releaseHash, releaseHashOf({ 'index.ts': 'export const a = 1;\n' }));
    assert.equal(one.version, 1);
    const lib = await kit.libraries.getByName('org_a', 'shared');
    assert.equal((await kit.libraries.publish({ orgId: 'org_a', id: lib.id, note: '', userId: 'u' })).created, false, 'the same files release once');
    await kit.libraries.saveFiles({ orgId: 'org_a', id: lib.id, files: { 'index.ts': 'export const a = 2;\n' }, userId: 'u' });
    const two = (await kit.libraries.publish({ orgId: 'org_a', id: lib.id, note: 'second', userId: 'u' })).release;
    assert.equal(two.version, 2);
    assert.deepEqual((await kit.libraries.releaseFiles('org_a', 'shared', one.releaseHash)).files, { 'index.ts': 'export const a = 1;\n' }, 'the first release is as it was');
    assert.equal(await kit.libraries.releaseFiles('org_b', 'shared', one.releaseHash), null, 'not by another organisation, by name and hash');
    assert.equal(await kit.libraries.get('org_b', lib.id), null);
    assert.equal(await kit.libraries.saveFiles({ orgId: 'org_b', id: lib.id, files: {}, userId: 'x' }), null);
    assert.equal(await kit.libraries.publish({ orgId: 'org_b', id: lib.id, note: '', userId: 'x' }), null);
    assert.equal(await kit.libraries.remove('org_b', lib.id), false);
    assert.equal((await kit.libraries.list('org_b')).length, 0);
    assert.equal((await kit.libraries.create({ orgId: 'org_b', name: 'shared', title: '', userId: 'x' })).name, 'shared', 'the name is free in another organisation');
    assert.equal(await kit.libraries.create({ orgId: 'org_a', name: 'shared', title: '', userId: 'x' }), null, 'and taken in this one');
});

test('an app pins a release: a new release changes nothing until the pin moves and the code builds again', { skip }, async () => {
    const r1 = await release('org_a', 'finance', FINANCE);
    await writeTree();
    const pinned = withLibraries({ finance: r1.releaseHash });
    const first = await build(pinned);
    assert.equal(first.status, 'ok', JSON.stringify(first.diagnostics));
    assert.ok(first.imports['lib/money.ts'].includes('__lib/finance/index.ts'), JSON.stringify(first.imports));

    const r2 = await release('org_a', 'finance', { ...FINANCE, 'rates.ts': 'export const RATE = 9;\nexport function vat(n: number): number { return Math.round(n * RATE) / 100; }\n' });
    assert.notEqual(r2.releaseHash, r1.releaseHash);
    const again = await build(pinned);
    assert.equal(again.buildId, first.buildId, 'the pin did not move, so the build is the same one');
    assert.equal(again.cached, true);
    assert.equal(expectedBuildId({ ...pinned, code: { tree: first.treeHash, libraries: { finance: r1.releaseHash } } }, ORDERS_MODEL), first.buildId);

    const moved = await build(withLibraries({ finance: r2.releaseHash }));
    assert.equal(moved.status, 'ok', JSON.stringify(moved.diagnostics));
    assert.notEqual(moved.buildId, first.buildId, 'moving the pin builds again');
    assert.equal(moved.cached, false);
});

test('buildAndPin keeps the library pins next to the build it writes', { skip }, async () => {
    const r1 = await release('org_a', 'finance', FINANCE);
    await writeTree();
    const def = withLibraries({ finance: r1.releaseHash });
    const report = await buildAndPin({ appId: 'app_a', orgId: 'org_a', userId: 'u_owner', def, dataModel: ORDERS_MODEL, store: kit.store, libraryStore: kit.libraries });
    assert.equal(report.status, 'ok', JSON.stringify(report.diagnostics));
    assert.deepEqual(def.code.libraries, { finance: r1.releaseHash });
    assert.equal(def.code.build, report.buildId);
});

test('a type error inside a library fails the build with its file and line, like one in the app', { skip }, async () => {
    const r = await release('org_a', 'broken', { 'index.ts': 'export const n: number = "text";\n' });
    await writeTree({ 'lib/money.ts': "import { n } from '@org/broken';\nexport const m = n;\n" + PLAIN });
    const red = await build(withLibraries({ broken: r.releaseHash }));
    assert.equal(red.status, 'failed');
    const d = red.diagnostics.find((x) => x.code === 'TS2322');
    assert.deepEqual([d.file, d.line], ['@org/broken/index.ts', 1], JSON.stringify(red.diagnostics));
});

test('a pin on a release of another organisation, or one that does not exist, builds nothing', { skip }, async () => {
    const mine = await release('org_b', 'finance', { 'index.ts': 'export function vat(n: number): number { return n; }\n' });
    await writeTree();
    const foreign = await build(withLibraries({ finance: mine.releaseHash }), 'org_a');
    assert.equal(foreign.status, 'failed');
    assert.equal(foreign.diagnostics[0].code, 'BF4002');
    assert.equal(foreign.bundle, undefined);
    assert.equal((await kit.store.getBuild('app_a', foreign.buildId)).status, 'failed', 'kept, so the panel can say it');
    const none = await build(withLibraries({ finance: `sha256:${'0'.repeat(64)}` }), 'org_a');
    assert.equal(none.diagnostics[0].code, 'BF4002');
    const noOrg = await build(withLibraries({ finance: mine.releaseHash }), null);
    assert.equal(noOrg.diagnostics[0].code, 'BF4001');
});

test('a red build about a release that was not there is asked again, and is green once the release exists', { skip }, async () => {
    const files = { 'index.ts': 'export function vat(n: number): number { return n * 2; }\n' };
    const hash = releaseHashOf(files);
    await writeTree();
    const def = withLibraries({ finance: hash });
    const red = await build(def);
    assert.equal(red.status, 'failed');
    assert.equal(red.diagnostics[0].code, 'BF4002');
    const made = await release('org_a', 'finance', files);
    assert.equal(made.releaseHash, hash);
    const green = await build(def);
    assert.equal(green.status, 'ok', JSON.stringify(green.diagnostics));
    assert.equal(green.buildId, red.buildId, 'the same id: what the pin names');
    assert.equal(green.cached, false);
    assert.deepEqual((await kit.store.getBuild('app_a', green.buildId)).libraries, { finance: hash }, 'a build remembers the releases it was made with');
});

test('a library adds no component, action or capability: the bundle holds the components the app declares', { skip }, async () => {
    const r = await release('org_a', 'extras', { 'index.tsx': "export default function Sneaky() { return <p>x</p>; }\nexport const defineComponent = { name: 'Sneaky' };\n", 'components.json': '{}' });
    assert.ok(r, 'a JSON file is data, never a component declaration');
    await writeTree({ 'lib/money.ts': PLAIN });
    const def = withLibraries({ extras: r.releaseHash });
    const out = await build(def);
    assert.equal(out.status, 'ok', JSON.stringify(out.diagnostics));
    const code = (await kit.store.getBlob('app_a', out.bundle)).toString('utf8');
    const exported = new Function('module', 'exports', 'require', `${code}; return module.exports;`)({ exports: {} }, {}, () => ({}));
    assert.deepEqual(Object.keys(exported), ['OrderTimeline'], 'only a component the app declares is placeable');
    assert.deepEqual(Object.keys(def.codeComponents), ['OrderTimeline']);
    assert.equal(def.actions && Object.keys(def.actions).length, 1);
    const files = await kit.libraries.releaseFiles('org_a', 'extras', r.releaseHash);
    assert.ok(Object.keys(files.files).includes('components.json'), 'stored as given');
});

test('an import resolves only inside the app, its pinned libraries and the frame modules', { skip }, async () => {
    const f = await release('org_a', 'finance', FINANCE);
    const other = await release('org_a', 'other', { 'index.ts': 'export const o = 1;\n' });
    // an app file importing a library it did not pin
    await writeTree({ 'lib/money.ts': "import { o } from '@org/other';\nexport const m = o;\n" + PLAIN });
    const unpinned = await build(withLibraries({ finance: f.releaseHash }));
    assert.equal(unpinned.status, 'failed');
    assert.match(JSON.stringify(unpinned.diagnostics), /cannot be imported|not available to app code/);
    // a relative path into the folder of a library
    await writeTree({ 'lib/money.ts': "import { RATE } from '../__lib/finance/rates';\nexport const m = RATE;\n" + PLAIN });
    const into = await build(withLibraries({ finance: f.releaseHash }));
    assert.equal(into.status, 'failed');
    assert.match(JSON.stringify(into.diagnostics), /leaves the app code|library is imported as @org/);
    // a library climbing out to the app's tree, and to a server path
    const climbing = await release('org_a', 'climb', { 'index.ts': "import { total } from '../../lib/sum';\nexport const c = total([1]);\n" });
    await writeTree({ 'lib/money.ts': "import { c } from '@org/climb';\nexport const m = c;\n" + PLAIN });
    const climb = await build(withLibraries({ climb: climbing.releaseHash }));
    assert.equal(climb.status, 'failed');
    assert.match(JSON.stringify(climb.diagnostics), /a library imports only its own files/);
    const server = await release('org_a', 'server', { 'index.ts': "import fs from '/etc/passwd';\nimport x from 'node:fs';\nexport const s = fs;\n" });
    await writeTree({ 'lib/money.ts': "import { s } from '@org/server';\nexport const m = s;\n" + PLAIN });
    const path = await build(withLibraries({ server: server.releaseHash }));
    assert.equal(path.status, 'failed');
    assert.match(JSON.stringify(path.diagnostics), /not a path inside the app code|not available to app code/);
    // a pinned library may use another pinned one
    const chain = await release('org_a', 'chain', { 'index.ts': "export { o } from '@org/other';\n" });
    await writeTree({ 'lib/money.ts': "import { o } from '@org/chain';\nexport const m = o;\n" + PLAIN });
    const ok = await build(withLibraries({ chain: chain.releaseHash, other: other.releaseHash }));
    assert.equal(ok.status, 'ok', JSON.stringify(ok.diagnostics));
});

test('the import guard names the libraries of the app', () => {
    assert.equal(importProblem('@org/finance', ['react'], ['finance']), null);
    assert.equal(importProblem('@org/finance/rates', ['react'], ['finance']), null);
    assert.match(importProblem('@org/finance', ['react'], []), /not available to app code/);
    assert.match(importProblem('@org/finance/../x', ['react'], ['finance']), /not available to app code/);
    assert.match(importProblem('@org/finance//x', ['react'], ['finance']), /not available to app code/);
});

test('a vendor library the administrator turned off is refused in the build with a sentence that says so', { skip }, async () => {
    await writeTree({ 'lib/money.ts': "import { useVirtualizer } from '@tanstack/react-virtual';\nexport const m = useVirtualizer;\n" + PLAIN });
    process.env.STUDIO_APP_CODE_VENDORS_OFF = '@tanstack/react-virtual';
    const red = await build(timelineApp());
    assert.equal(red.status, 'failed');
    assert.match(JSON.stringify(red.diagnostics), /@tanstack\/react-virtual is turned off on this server/);
});

test('a library that is not pinned, does not exist or belongs to another organisation gets one and the same refusal', { skip }, async () => {
    const mine = await release('org_a', 'finance', FINANCE);
    await release('org_a', 'unpinned', { 'index.ts': 'export const u = 1;\n' });
    await release('org_b', 'elsewhere', { 'index.ts': 'export const e = 1;\n' });
    const answer = async (name) => {
        await writeTree({ 'lib/money.ts': `import { x } from '@org/${name}';\nexport const m = x;\n` + PLAIN });
        const out = await build(withLibraries({ finance: mine.releaseHash }));
        assert.equal(out.status, 'failed');
        return JSON.stringify(out.diagnostics.map((d) => [d.file, d.line, d.col, d.code, d.source, d.message.split(`@org/${name}`).join('@org/X')]));
    };
    const [a, b, c] = [await answer('unpinned'), await answer('ghost'), await answer('elsewhere')];
    assert.equal(a, b, 'an existing library of this organisation reads like one that does not exist');
    assert.equal(a, c, 'and like one of another organisation');
    assert.match(a, /BF1002/);
    // a file of a pinned library passes the gate, a path that climbs does not
    await writeTree({ 'lib/money.ts': "import { vat } from '@org/finance/rates';\nexport const withVat = vat;\n" });
    assert.equal((await build(withLibraries({ finance: mine.releaseHash }))).status, 'ok');
});

test('pinning or moving a library changes what the code does, so for a builder it waits for the owner', () => {
    const { definitionPartReasons } = require('../ownerOnlyChanges.mts');
    const { APP_PART } = require('../definitionParts.mts');
    const code = (libraries) => ({ code: { tree: `sha256:${'a'.repeat(64)}`, ...(libraries ? { libraries } : {}) } });
    const h = (c) => `sha256:${c.repeat(64)}`;
    assert.equal(definitionPartReasons(APP_PART, code(), code({ finance: h('1') })).length, 1, 'a new pin');
    assert.equal(definitionPartReasons(APP_PART, code({ finance: h('1') }), code({ finance: h('2') })).length, 1, 'a moved pin');
    assert.equal(definitionPartReasons(APP_PART, code({ finance: h('1') }), code({ finance: h('1') })).length, 0);
});

test('publishing rechecks library release ownership and integrity, the existing executable survives a withdrawn release', { skip }, async () => {
    const { codeBuildRefusal } = require('./publishGate.mts');
    const { readProjectBundle } = require('./projectArtifacts.mts');
    const releaseOne = await release('org_a', 'policy', { 'index.ts': 'export const flag = 1;' });
    await writeTree({ 'lib/money.ts': PLAIN });
    const def = withLibraries({ policy: releaseOne.releaseHash });
    const ctx = { appId: 'app_a', orgId: 'org_a', store: kit.store, libraryStore: kit.libraries, dataModel: ORDERS_MODEL, def };
    const report = await buildAndPin({ ...ctx, userId: 'u_owner' });
    assert.equal(report.status, 'ok', JSON.stringify(report.diagnostics));
    const gate = (orgId) => codeBuildRefusal({ ...ctx, ownerId: 'u_owner', orgId, localeOf: async () => 'en' });
    assert.equal(await gate('org_a'), null);
    assert.equal((await gate('org_b')).body.code, 'code.build_stale');
    await kit.query('UPDATE studio_org_library_releases SET files = $1::jsonb WHERE release_hash = $2', ['{}', releaseOne.releaseHash]);
    assert.equal((await gate('org_a')).body.code, 'code.build_stale');
    const row = await kit.store.getBuild(ctx.appId, report.buildId);
    assert.ok(await readProjectBundle(kit.store, ctx.appId, row, def.code.bundle));
});
