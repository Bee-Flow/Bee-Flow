'use strict';
/** The compiler accepts project data only. It never evaluates scripts or reads the enclosing server. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { buildStyles, buildVite } = require('./projectCompiler.mts');
const { runCompiler, inPool, _poolState } = require('./compilerProcess.mts');
const { buildAppCode } = require('./buildWorker.mts');
const { checkSources } = require('./compiler/sourceGate.mts');
const { pgliteCodeStore } = require('./code.testkit.mts');
const { frameModules } = require('./vendorPackage.mts');
const { projectToolchain } = require('./compilerToolchain.mts');
const { projectImport } = require('../../shared/appCode/build.mjs');

const main = 'export default function Home() { return <article>Local</article>; }';
function project(files = {}) {
    return { files: { 'Home.tsx': main, ...files }, entries: { Home: 'Home.tsx' }, classes: {}, vendors: {}, components: {}, packages: frameModules(), libraries: [] };
}

async function configured(key, value, run) {
    const was = process.env[key];
    try {
        process.env[key] = String(value);
        return await run();
    } finally {
        if (was === undefined) delete process.env[key];
        else process.env[key] = was;
    }
}

test('a project never runs unconfined on an unsupported platform, even without NODE_ENV', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
    const was = process.env.NODE_ENV;
    try {
        Object.defineProperty(process, 'platform', { value: 'darwin' });
        delete process.env.NODE_ENV;
        const run = await runCompiler(process.execPath, process.cwd(), ['-e', 'console.log("unexpected")'], {
            readRoots: [], ms: 5000, memoryMb: 256,
        });
        assert.equal(run.isolationFailed, true);
        assert.equal(run.output, '');
    } finally {
        Object.defineProperty(process, 'platform', descriptor);
        if (was === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = was;
    }
});

test('a missing sandbox input stops the compiler without an unconfined retry or host output', { skip: process.platform !== 'linux' }, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-studio-unavailable-'));
    try {
        const run = await runCompiler(process.execPath, dir, ['-e', 'console.log("unexpected")'], {
            readRoots: [path.join(dir, 'missing-input')], ms: 5000, memoryMb: 256,
        });
        assert.equal(run.isolationFailed, true);
        assert.equal(run.output, '');
        assert.equal(run.stopped, null);
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
});

test('the Linux launcher confines native code to its read list, without sockets, writes or server environment', { skip: process.platform !== 'linux' }, async () => {
    const outer = await fs.mkdtemp(path.join(os.tmpdir(), 'bf-studio-probe-'));
    const dir = path.join(outer, 'project');
    try {
        await fs.mkdir(dir);
        await fs.writeFile(path.join(outer, 'other.txt'), 'outside');
        await fs.writeFile(path.join(dir, 'selected.txt'), 'inside');
        const probe = `
            const fs = require('node:fs');
            const check = (fn) => { try { return fn(); } catch (e) { return e.code; } };
            const report = {
                selected: fs.readFileSync('selected.txt', 'utf8'),
                other: check(() => fs.readFileSync('../other.txt', 'utf8')),
                write: check(() => fs.writeFileSync('cannot-write', 'changed')),
                environment: Object.keys(process.env).sort()
            };
            const socket = require('node:net').createServer();
            socket.once('error', (e) => process.stdout.write(JSON.stringify({ ...report, socket: e.code })));
            socket.listen(0, '127.0.0.1', () => { socket.close(); process.exitCode = 1; });
        `;
        const out = await configured('NODE_V8_COVERAGE', outer, () =>
            runCompiler(process.execPath, dir, ['--openssl-config=/dev/null', '-e', probe], { ms: 5000, memoryMb: 256, readRoots: ['/dev/null'], input: '' }));
        assert.equal(out.exitCode, 0);
        const checks = JSON.parse(out.output);
        assert.equal(checks.selected, 'inside');
        assert.equal(checks.other, 'EACCES');
        assert.equal(checks.write, 'EACCES');
        assert.equal(checks.socket, 'EPERM');
        assert.deepEqual(checks.environment, ['NODE_ENV', 'RAYON_NUM_THREADS', 'UV_THREADPOOL_SIZE']);
    } finally {
        await fs.rm(outer, { recursive: true, force: true });
    }
});

test('Vite never evaluates project code, reads host env values or consults the server package tree', async () => {
    const source = `if (typeof window === 'undefined') throw new Error('browser-only module');
export default function Home() { return <div>{import.meta.env.VITE_STUDIO_TEST_CANARY}</div> }`;
    const out = await configured('VITE_STUDIO_TEST_CANARY', 'canary-from-parent', () => buildVite(project({ 'Home.tsx': source })));
    assert.deepEqual(out.diagnostics, []);
    assert.match(out.chunks['entry.js'], /browser-only module/);
    assert.ok(!JSON.stringify(out).includes('canary-from-parent'));
    const { readRoots } = projectToolchain();
    for (const root of [process.cwd(), path.resolve('node_modules'), path.resolve('node_modules/express')]) {
        assert.ok(!readRoots.includes(root));
    }
});

test('declarations, dynamic modules and globs cannot extend or escape the project, even in unused files', () => {
    const refused = [
        'import "node:fs";', 'import "/root.ts";', 'import "https://example.invalid/x";',
        'import "react/secret";', 'import "@/../x";', 'import "@org/unknown";',
        'export { x } from "./__lib/foreign/secret";', 'import type { Foo } from "node:vm";',
        'const path = "./Entry"; export const loader = () => import(path);',
        'const w = new Worker(new URL("./w.ts", import.meta.url));',
        'const files = import.meta.glob("../**/*.ts");', 'const files = import.meta.glob("./**/../*.ts");',
        'const files = import.meta.glob("./{..,sub}/**/*.ts");', 'const files = import.meta.glob("./**", { query:"?raw" });',
        'const files = import.meta.glob("./**", { base: "../other" });', 'const req = require("react");',
        'declare module "virtual" { export const flag: boolean; }',
        '// @ts-nocheck\nexport const x: number = false;', '/* @jsxImportSource elsewhere */ export {};',
    ];
    for (const text of refused) {
        assert.throws(() => checkSources(project({ 'unused.ts': text })), (e) => e.diagnostic?.file === 'unused.ts', text);
    }
    assert.throws(() => checkSources(project({ 'globals.d.ts': 'declare const injected: string;' })), (e) => e.diagnostic?.code === 'BF2006');
    const managed = project({
        '__lib/one/index.ts': 'export const x = 1;',
        '__lib/two/index.ts': 'export const y = 2;',
        '__lib/two/Card.tsx': 'export default () => null;',
    });
    assert.deepEqual(projectImport(managed, '__lib/one/index.ts', './index.jsx'), { id: '__lib/one/index.ts', external: false });
    for (const spec of ['@/Home', '../../Home.jsx', '../two', '../two/Card.jsx', '../two/index.jsx', './missing.jsx']) {
        assert.ok(projectImport(managed, '__lib/one/index.ts', spec).error, spec);
    }
});

test('the worker blocks unapproved imports, missing CSS resources, remote URLs, CSS cycles and glob traversal without returning host paths', async () => {
    const attempts = [
        buildVite(project({ 'extra.ts': 'import "node:os";' })),
        buildVite(project({ 'extra.ts': 'export const files = import.meta.glob("../../**");' })),
        buildStyles(project({ 'main.css': 'p { background: url(https://example.invalid/x.png); }' })),
        buildStyles(project({ 'main.css': '@import "./missing.css";' })),
        buildStyles(project({ 'main.css': '@import "./other.css";', 'other.css': '@import "./main.css";' })),
    ];
    const outputs = await Promise.all(attempts);
    assert.deepEqual(outputs.map((out) => out.diagnostics[0]?.code), ['BF1002', 'BF2005', 'BF2101', 'BF2101', 'BF2103']);
    for (const out of outputs) {
        assert.equal(out.chunks, undefined);
        assert.equal(out.styles, undefined);
        assert.doesNotMatch(JSON.stringify(out), /bf-vite-|node_modules|\/tmp\//);
    }
});

test('the build pool queues Vite with TS, applies its time and memory limits and recovers', async (t) => {
    await configured('STUDIO_APP_CODE_BUILD_CONCURRENCY', 1, async () => {
        let free;
        const busy = inPool(() => new Promise((resolve) => { free = resolve; }));
        const queued = buildVite(project());
        const start = performance.now();
        assert.deepEqual(_poolState(), { running: 1, waiting: 1 });
        free();
        await busy;
        assert.deepEqual(_poolState(), { running: 1, waiting: 0 });
        t.diagnostic('Queue handoff in ms: ' + (performance.now() - start).toFixed(2));
        assert.deepEqual((await queued).diagnostics, []);
    });
    const bounded = (key) => configured(key, 1, () => buildVite(project()));
    assert.equal((await bounded('STUDIO_APP_CODE_BUILD_MS')).diagnostics[0]?.code, 'BF2003');
    if (process.platform === 'linux') assert.equal((await bounded('STUDIO_APP_CODE_BUILD_MEMORY_MB')).diagnostics[0]?.code, 'BF2004');
    assert.deepEqual(_poolState(), { running: 0, waiting: 0 });
});

test('the output cap covers JS, map and manifest. Retrying a failed project works, unchanged inputs are isolated by app', async () => {
    const kit = await pgliteCodeStore();
    const def = { codeComponents: { Home: { label: 'Home', entry: 'Home.tsx' } } };
    const build = (appId) => buildAppCode({ appId, orgId: 'org_a', userId: 'owner', store: kit.store, def });
    try {
        for (const appId of ['app_a', 'app_b']) await kit.writeAll(appId, project().files);
        const first = await build('app_a');
        assert.equal(first.status, 'ok', JSON.stringify(first.diagnostics));
        const row = await kit.store.getBuild('app_a', first.buildId);
        const sizes = await Promise.all([row.artifacts.bundle, row.artifacts.manifest, row.sourcemaps.bundle].map(async (hash) => (await kit.store.getBlob('app_a', hash)).length));
        const size = sizes.reduce((a, b) => a + b);
        const limited = (limit) => configured('STUDIO_APP_CODE_BUILD_OUTPUT_BYTES', limit, () => build('app_b'));
        const failed = await limited(size - 1);
        assert.equal(failed.status, 'failed');
        assert.equal(failed.diagnostics[0].code, 'BF2007');
        assert.equal(failed.bundle, undefined);
        assert.equal(await kit.store.getBlob('app_b', first.bundle), null);
        const retry = await limited(size);
        assert.equal(retry.status, 'ok');
        assert.equal(retry.buildId, first.buildId);
        assert.equal(retry.bundle, first.bundle);
    } finally {
        await kit.close();
    }
});
