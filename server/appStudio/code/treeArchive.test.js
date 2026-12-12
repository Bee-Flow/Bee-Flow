'use strict';
/**
 * The code tree as one archive (./treeArchive.mts) and the MCP tools that move it (app_code_export,
 * app_code_import in ./codeTools.mts): a round trip keeps every file, an import is built again and
 * pinned, and an archive is a claim from outside (links, damage, size and the file rules refuse).
 * The store on PGlite.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test appStudio/code/treeArchive.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { gzipSync, gunzipSync } = require('node:zlib');

const tools = require('./codeTools.mts');
const { packTree, unpackTree } = require('./treeArchive.mts');
const { _setCodeStore } = require('../../stores/studioAppCode/index.mts');
const { _setOrgStore } = require('../featureSwitch.mts');
const { toolchain } = require('./typecheck.mts');
const { timelineApp, ORDERS_MODEL, TIMELINE_FILES, pgliteCodeStore } = require('./code.testkit.mts');

const needsTsc = { skip: 'error' in toolchain() && 'TypeScript 7 is not installed' };
const FILES = Object.entries(TIMELINE_FILES).map(([path, text]) => ({ path, text }));
let kit;

before(async () => {
    kit = await pgliteCodeStore();
    _setCodeStore(kit.store);
    _setOrgStore({ read: async () => ({}), write: async () => {} });
    process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
});
after(async () => {
    _setCodeStore(null);
    _setOrgStore();
    delete process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED;
    await kit.close();
});

/** A tar entry the way other tools write one: name, type, body, a valid checksum. */
function rawEntry(name, type, body = '') {
    const h = Buffer.alloc(512, 0);
    h.write(name, 0, 'utf8');
    h.write('0000644\0', 100, 'ascii');
    h.write(`${Buffer.byteLength(body).toString(8).padStart(11, '0')}\0`, 124, 'ascii');
    h.write(type, 156, 'ascii');
    h.write('ustar\0', 257, 'ascii');
    h.write('00', 263, 'ascii');
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
    const b = Buffer.from(body, 'utf8');
    return Buffer.concat([h, b, Buffer.alloc((512 - (b.length % 512)) % 512, 0)]);
}
const tarOf = (...entries) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024, 0)]));
const pax = (key, value) => { const rest = ` ${key}=${value}\n`; let n = rest.length + 1; while (String(n).length + rest.length !== n) n += 1; return `${n}${rest}`; };

test('an archive keeps every file and its text, in path order, the longest allowed paths included', () => {
    const deep = { path: `components/${'D'.repeat(200 - 'components/'.length - '/x.tsx'.length)}/x.tsx`, text: 'export const a = 1;\n' };
    const flat = { path: `${'F'.repeat(196)}.tsx`, text: 'export const b = 2;\n' };
    const lastLong = { path: `lib/${'L'.repeat(150)}.ts`, text: 'export const c = 3;\n' };
    for (const long of [deep, flat, lastLong]) assert.equal(long.path.length <= 200, true);
    const out = unpackTree(packTree([...FILES, deep, flat, lastLong]));
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.files.map((f) => f.path), [...FILES.map((f) => f.path), deep.path, flat.path, lastLong.path].sort());
    for (const long of [deep, flat, lastLong]) assert.equal(out.files.find((f) => f.path === long.path).text, long.text, `${long.path.length} characters survive`);
});

test('archives of common tools: PAX and GNU long names are read, global headers and directories skipped, macOS metadata left out', () => {
    const long = `components/${'Long'.repeat(40)}.tsx`;
    const gnu = `lib/${'G'.repeat(120)}.ts`;
    const out = unpackTree(tarOf(
        rawEntry('pax_global_header', 'g', pax('comment', 'from git')),
        rawEntry('lib/', '5'),
        rawEntry('PaxHeader/x', 'x', pax('path', long) + pax('mtime', '1')),
        rawEntry('truncated', '0', 'export const p = 1;\n'),
        rawEntry('././@LongLink', 'L', gnu),
        rawEntry('truncated2', '0', 'export const g = 1;\n'),
        rawEntry('lib/._sum.ts', '0', 'Mac'),
        rawEntry('./lib/sum.ts', '0', 'export const s = 1;\n'),
    ));
    assert.equal(out.error, undefined, out.error);
    assert.deepEqual(out.files.map((f) => f.path), [long, gnu, 'lib/sum.ts']);
    assert.match(out.warnings[0], /macOS metadata/);
});

test('an archive is refused whole: a link, a bad checksum, damage, too large, too many entries, or one file the rules refuse', () => {
    const tar = gunzipSync(packTree(FILES.slice(0, 1)));
    const link = Buffer.from(tar);
    link[156] = '2'.charCodeAt(0);
    assert.match(unpackTree(gzipSync(link)).error, /checksum/, 'a changed header byte breaks its checksum');
    assert.match(unpackTree(tarOf(rawEntry('lib/a.ts', '2'))).error, /not a plain file/);
    assert.match(unpackTree(Buffer.from('not an archive')).error, /not a gzipped tar/);
    process.env.STUDIO_APP_CODE_ARCHIVE_BYTES = '10';
    try { assert.match(unpackTree(packTree(FILES)).error, /STUDIO_APP_CODE_ARCHIVE_BYTES/); } finally { delete process.env.STUDIO_APP_CODE_ARCHIVE_BYTES; }
    process.env.STUDIO_APP_CODE_ARCHIVE_ENTRIES = '2';
    try { assert.match(unpackTree(packTree(FILES)).error, /more than 2 entries \(STUDIO_APP_CODE_ARCHIVE_ENTRIES\)/); } finally { delete process.env.STUDIO_APP_CODE_ARCHIVE_ENTRIES; }
    const bad = unpackTree(packTree([{ path: '../escape.tsx', text: 'x' }, ...FILES]));
    assert.match(bad.error, /refused, nothing was imported/, 'one refused file refuses the archive, never part of the tree');
    assert.match(unpackTree(packTree([{ path: 'notes.md', text: 'x' }])).error, /refused, nothing was imported/);
});

test('an import that is refused, or whose write fails, leaves the working tree as it was', async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    const before = (await kit.store.listFiles('app_a')).map((f) => [f.path, f.fileVersion]);
    const wrap = { def: timelineApp(), appId: 'app_a', orgId: 'org_a', userId: 'u_owner', dataModel: ORDERS_MODEL };
    const dropped = await tools.importCode(wrap, { archive: packTree([{ path: 'notes.md', text: 'x' }]).toString('base64') });
    assert.match(dropped.error, /nothing was imported/);
    assert.deepEqual((await kit.store.listFiles('app_a')).map((f) => [f.path, f.fileVersion]), before, 'nothing deleted, nothing written');
    process.env.STUDIO_APP_CODE_BYTES = '200';
    try {
        const big = packTree([{ path: 'lib/a.ts', text: 'export const a = 1;\n' }, { path: 'lib/b.ts', text: `export const b = "${'b'.repeat(400)}";\n` }]);
        const failed = await tools.importCode(wrap, { archive: big.toString('base64') });
        assert.match(failed.error, /Nothing was imported|nothing was imported/);
    } finally { delete process.env.STUDIO_APP_CODE_BYTES; }
    const after = await kit.store.listFiles('app_a');
    assert.deepEqual(after.map((f) => f.path), before.map(([p]) => p), 'the tree is put back');
    for (const [path, text] of Object.entries(TIMELINE_FILES)) assert.equal((await kit.store.readFile('app_a', path)).text, text);
});

test('a write that fails half way puts the working tree back: every file it had, with its text and origin, and nothing else', async () => {
    const { replaceTree } = require('./treeReplace.mts');
    await kit.query("INSERT INTO studio_apps (id, user_id) VALUES ('app_r', 'u_owner')");
    await kit.writeAll('app_r', { 'lib/keep.ts': 'export const keep = 1;\n', 'lib/old.ts': 'export const old = 1;\n' });
    let writes = 0;
    const flaky = { ...kit.store, writeFile: async (input) => (input.path === 'lib/second.ts' && (writes += 1) ? { ok: false, conflict: true, current: 9 } : kit.store.writeFile(input)) };
    const problem = await replaceTree({ appId: 'app_r', orgId: 'org_a', userId: 'u_owner', def: {}, store: flaky },
        [{ path: 'lib/first.ts', text: 'export const f = 1;\n' }, { path: 'lib/keep.ts', text: 'export const keep = 2;\n' }, { path: 'lib/second.ts', text: 'export const s = 1;\n' }]);
    assert.match(problem, /lib\/second\.ts/);
    const files = await kit.store.listFiles('app_r');
    assert.deepEqual(files.map((f) => [f.path, f.origin]), [['lib/keep.ts', 'ai'], ['lib/old.ts', 'ai']]);
    assert.equal((await kit.store.readFile('app_r', 'lib/keep.ts')).text, 'export const keep = 1;\n');
});

test('export and import over the tools: the imported tree is built again and pinned', needsTsc, async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    const wrap = { def: timelineApp(), appId: 'app_a', orgId: 'org_a', userId: 'u_owner', dataModel: ORDERS_MODEL };
    const exported = await tools.exportCode(wrap, {});
    assert.equal(exported.files, 3);
    const target = { def: timelineApp(), appId: 'app_b', orgId: 'org_a', userId: 'u_owner', dataModel: ORDERS_MODEL };
    await kit.writeAll('app_b', { 'lib/old.ts': 'export const old = 1;\n' });
    const imported = await tools.importCode(target, { archive: exported.archive });
    assert.equal(imported.imported, 3);
    assert.equal(imported.build.status, 'ok', JSON.stringify(imported.build));
    assert.equal(imported.build.cached, false, 'built here, from the files');
    assert.equal(target.def.code.build, imported.build.buildId, 'the new build is pinned in the draft');
    assert.deepEqual((await kit.store.listFiles('app_b')).map((f) => [f.path, f.origin]), FILES.map((f) => [f.path, 'import']).sort(), 'a file the archive does not hold is gone');
    assert.match((await tools.importCode(target, {})).error, /archive/);
});
