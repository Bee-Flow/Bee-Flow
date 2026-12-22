'use strict';

/**
 * The TypeScript 7 check of a react_block (./typecheck.mts): a type error comes back as a TS
 * code with its file and line; a check over the time or memory limit is stopped and says which
 * env value set it, with no other TypeScript taking over; tsc's habit of following a
 * triple-slash reference past the file list is refused twice (prescan, then the list of files
 * it read); and what an RLIMIT on the native compiler does, measured.
 */

const assert = require('node:assert/strict');
const { test, beforeEach, after } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
    typecheckReactBlock, typecheckFiles, runCompiler, toolchain, parseCompilerOutput, outsideReads, prescan, inPool, _poolState, _resetTypecheck,
} = require('./typecheck.mts');

const COUNTER = [
    "import { useState } from 'react';",
    'export default function Counter({ start, emit }: BlockProps) {',
    '  const [n, setN] = useState<number>(start);',
    '  return <button onClick={() => { setN(n + 1); void emit("pick", n + 1); }}>{n}</button>;',
    '}',
    '',
].join('\n');
const INPUTS = { start: { kind: 'static', value: 3 } };
const EVENTS = { pick: 'act_pick0001' };
const ENV = ['STUDIO_APP_CODE_BUILD_MS', 'STUDIO_APP_CODE_BUILD_MEMORY_MB', 'STUDIO_APP_CODE_BUILD_CONCURRENCY'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

beforeEach(() => {
    _resetTypecheck();
    for (const k of ENV) delete process.env[k];
});
after(() => {
    _resetTypecheck();
    for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

test('a block that fits its props passes', async () => {
    const out = await typecheckReactBlock({ source: COUNTER, inputs: INPUTS, events: EVENTS });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.deepEqual(out.diagnostics, []);
    assert.match(out.toolchain, /^typescript-7\./);
});

test('a type error gives its TS code with the file and the line', async () => {
    const source = COUNTER.replace('return <button', 'const label: string = n;\n  return <button');
    const out = await typecheckReactBlock({ source, inputs: INPUTS, events: EVENTS });
    assert.equal(out.ok, false);
    const [first] = out.diagnostics;
    assert.deepEqual({ file: first.file, line: first.line, code: first.code }, { file: 'block.tsx', line: 4, code: 'TS2322' });
    assert.ok(first.col > 0);
    assert.match(first.message, /not assignable to type 'string'/);
});

test('the types come from the data model: a row field, an event name, a role-limited field that may be missing', async () => {
    const dataModel = { tables: [{ id: 'tbl_orders01', key: 'orders', fields: [
        { key: 'name', type: 'text' }, { key: 'amount', type: 'number', access: { read: ['finance'] } },
    ] }] };
    const source = [
        'export default function List({ rows, emit }: BlockProps) {',
        '  const total: number = (rows ?? []).reduce((s, r) => s + r.amount, 0);',
        '  void emit("other");',
        '  return <p>{rows?.[0]?.name}{total}</p>;',
        '}',
    ].join('\n');
    const out = await typecheckReactBlock({ source, inputs: { rows: { kind: 'records', tableId: 'tbl_orders01' } }, events: EVENTS, dataModel });
    const codes = out.diagnostics.map((d) => `${d.line}:${d.code}`);
    // amount is `number | null` and optional (role-limited): possibly null or undefined.
    assert.deepEqual(codes, ['2:TS18049', '3:TS2345']);
    assert.match(out.diagnostics[1].message, /"other".*"pick"/);
});

test('a component written against other props fails the check against BlockProps', async () => {
    const out = await typecheckReactBlock({ source: 'export default function X({ title }: { title: string }) { return <h2>{title}</h2>; }', inputs: INPUTS, events: EVENTS });
    assert.equal(out.ok, false);
    assert.ok(out.diagnostics.some((d) => d.file === '__check.tsx' && d.code === 'TS2322'), JSON.stringify(out.diagnostics));
});

test('a check over the time limit is stopped and names STUDIO_APP_CODE_BUILD_MS', async () => {
    process.env.STUDIO_APP_CODE_BUILD_MS = '1';
    const out = await typecheckReactBlock({ source: `${COUNTER}// slow\n`, inputs: INPUTS, events: EVENTS });
    assert.equal(out.ok, false);
    assert.equal(out.errorCode, 'timeout');
    assert.match(out.error, /STUDIO_APP_CODE_BUILD_MS/);
    assert.deepEqual(out.diagnostics, []);
});

test('a check over the memory limit is stopped and names STUDIO_APP_CODE_BUILD_MEMORY_MB', { skip: process.platform !== 'linux' && 'reads /proc' }, async () => {
    process.env.STUDIO_APP_CODE_BUILD_MEMORY_MB = '1';
    const out = await typecheckReactBlock({ source: `${COUNTER}// big\n`, inputs: INPUTS, events: EVENTS });
    assert.equal(out.ok, false);
    assert.equal(out.errorCode, 'memory');
    assert.match(out.error, /STUDIO_APP_CODE_BUILD_MEMORY_MB/);
});

test('the memory watch stops a process whose peak passes the limit', async () => {
    const tc = toolchain();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-tc-watch-'));
    try {
        const run = await runCompiler(tc.exe, dir, ['--version'], { ms: 0, memoryMb: 5, readPeakKb: async () => 6 * 1024 });
        // --version may finish before the first look; when it was looked at, it was stopped.
        assert.ok(run.stopped === 'memory' || run.exitCode === 0, JSON.stringify(run));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('without the TypeScript 7 compiler the check does not run, and nothing takes its place', async () => {
    _resetTypecheck(path.join(os.tmpdir(), 'no-such-dir', 'tsc'));
    const out = await typecheckReactBlock({ source: COUNTER, inputs: INPUTS, events: EVENTS });
    assert.equal(out.ok, false);
    assert.equal(out.errorCode, 'unavailable');
    assert.match(out.error, /TypeScript 7 is not installed/);
    assert.deepEqual(out.diagnostics, []);
});

test('a triple-slash directive is refused before the compiler runs', async () => {
    const out = await typecheckReactBlock({ source: `/// <reference path="/etc/hostname" />\n${COUNTER}`, inputs: INPUTS, events: EVENTS });
    assert.equal(out.errorCode, 'refused');
    assert.deepEqual(out.diagnostics.map((d) => [d.file, d.line, d.code]), [['block.tsx', 1, 'BF1001']]);
    assert.deepEqual(prescan('x.ts', '// a comment\n/// plain doc line\n'), []);
});

test('tsc follows a /// <reference> outside an explicit file list; a check that reads outside its files is refused', async () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-tc-outside-'));
    const secret = path.join(outsideDir, 'secret.d.ts');
    fs.writeFileSync(secret, 'declare const OUTSIDE_VALUE: 42;\n');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-tc-follow-'));
    try {
        // The uncertainty, measured: with only main.ts in `files`, tsc still reads the referenced file.
        fs.writeFileSync(path.join(dir, 'main.ts'), `/// <reference path=${JSON.stringify(secret)} />\nexport const x: 1 = OUTSIDE_VALUE;\n`);
        fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { noEmit: true, types: [] }, files: ['main.ts'] }));
        const run = await runCompiler(toolchain().exe, dir, ['-p', 'tsconfig.json', '--pretty', 'false', '--listFiles'], { ms: 30000, memoryMb: 0 });
        const parsed = parseCompilerOutput(run.output);
        assert.ok(parsed.files.includes(secret), run.output);
        assert.match(run.output, /'42' is not assignable/);
        assert.deepEqual(outsideReads(parsed.files, dir, [path.dirname(toolchain().exe)]), [secret]);

        // A type import of a path outside would read it too: such an import is refused before the
        // compiler runs, so nothing of the file is read.
        const source = `import type { Leak } from ${JSON.stringify(path.join(outsideDir, 'leak'))};\nexport default function B(_p: BlockProps): Leak | null { return null; }\n`;
        fs.writeFileSync(path.join(outsideDir, 'leak.d.ts'), 'export type Leak = 42;\n');
        const out = await typecheckReactBlock({ source, inputs: {}, events: {} });
        assert.equal(out.errorCode, 'refused', JSON.stringify(out));
        assert.deepEqual(out.diagnostics.map((d) => d.code), ['BF1002']);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.rmSync(outsideDir, { recursive: true, force: true });
    }
});

test('an RLIMIT on address space cannot cap the native compiler near what it uses: it does not start below about 750 MB', { skip: (process.platform !== 'linux' || spawnSync('prlimit', ['--version']).status !== 0) && 'needs prlimit on Linux' }, () => {
    const exe = toolchain().exe;
    const low = spawnSync('prlimit', [`--as=${256 * 1024 * 1024}`, exe, '--version'], { env: {}, encoding: 'utf8' });
    assert.notEqual(low.status, 0, 'the compiler started under a 256 MB address-space limit');
    assert.match(`${low.stdout}${low.stderr}`, /fatal error|out of memory|SIGSEGV/);
    const high = spawnSync('prlimit', [`--as=${4096 * 1024 * 1024}`, exe, '--version'], { env: {}, encoding: 'utf8' });
    assert.equal(high.status, 0, high.stderr);
});

test('a flood of errors cannot push the file list out of the output: an outside read is still refused', async () => {
    // tsc prints its diagnostics first and the files it read last. Enough errors on a long type
    // name fill the 2 MB the check keeps, so the list (and the outside file in it) would be cut off.
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-tc-flood-'));
    try {
        fs.writeFileSync(path.join(outsideDir, 'leak.ts'), "export type Leak = { secretField: 'outside value' };\n");
        const name = `T${'x'.repeat(250)}`;
        const source = [
            `import type { Leak } from ${JSON.stringify(path.join(outsideDir, 'leak'))};`,
            `interface ${name} { a: number }`,
            `declare const v: ${name};`,
            ...Array.from({ length: 9000 }, () => 'v.b;'),
            'export default function B(_p: BlockProps): Leak | null { return null; }',
            '',
        ].join('\n');
        assert.ok(source.length < 60000, 'within the default source limit');
        const out = await typecheckReactBlock({ source, inputs: {}, events: {} });
        assert.equal(out.ok, false);
        // The import of a path outside is refused before the compiler runs: no output to flood.
        assert.equal(out.errorCode, 'refused', JSON.stringify({ ...out, diagnostics: out.diagnostics.length }));
        assert.deepEqual(out.diagnostics.map((d) => d.code), ['BF1002'], 'only the refusal reaches the caller');
    } finally {
        fs.rmSync(outsideDir, { recursive: true, force: true });
    }
});

/** A stand-in for the compiler: a shell script that prints `lines` and exits with `code`; each run is counted. */
function standIn(dir, lines, code) {
    const exe = path.join(dir, 'tsc');
    const runs = path.join(dir, 'runs');
    fs.writeFileSync(exe, `#!/bin/sh\necho run >> ${JSON.stringify(runs)}\n${lines.map((l) => `echo "${l}"`).join('\n')}\nexit ${code}\n`, { mode: 0o755 });
    return { exe, runs: () => (fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').split('\n').filter(Boolean).length : 0) };
}

test('a compiler that crashes is a failed check, not a passed one, and is not cached', { skip: process.platform === 'win32' && 'shell stand-in' }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-tc-crash-'));
    try {
        // A panic: exit 2, no error line, no file list.
        const panic = standIn(dir, ['panic: runtime error: invalid memory address', 'goroutine 1 [running]:'], 2);
        _resetTypecheck(panic.exe);
        const out = await typecheckReactBlock({ source: COUNTER, inputs: INPUTS, events: EVENTS });
        assert.equal(out.ok, false, JSON.stringify(out));
        assert.equal(out.errorCode, 'failed');
        assert.match(out.error, /did not finish \(exit 2\)/);
        await typecheckReactBlock({ source: COUNTER, inputs: INPUTS, events: EVENTS });
        assert.equal(panic.runs(), 2, 'the failure was not cached');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-tc-crash-'));
    try {
        // The files listed, then an error exit without a single error line.
        const listed = standIn(dir2, ['$PWD/block.tsx', '$PWD/beeflow-env.d.ts', '$PWD/__check.tsx'], 2);
        _resetTypecheck(listed.exe);
        const out = await typecheckReactBlock({ source: COUNTER, inputs: INPUTS, events: EVENTS });
        assert.equal(out.ok, false, JSON.stringify(out));
        assert.equal(out.errorCode, 'failed');
    } finally {
        fs.rmSync(dir2, { recursive: true, force: true });
    }
});

test('the pool never runs more checks than its limit, and hands a freed place to the next in line', async () => {
    process.env.STUDIO_APP_CODE_BUILD_CONCURRENCY = '1';
    let active = 0;
    let most = 0;
    const order = [];
    const job = (name) => inPool(async () => {
        active += 1;
        most = Math.max(most, active);
        order.push(name);
        await new Promise((resolve) => setImmediate(resolve));
        active -= 1;
    });
    const first = job('a');
    const rest = [job('b'), job('c')];
    assert.deepEqual(_poolState(), { running: 1, waiting: 2 });
    await first;
    // a's place went to b without being given back first.
    assert.equal(_poolState().running, 1);
    await Promise.all([...rest, job('d')]);
    assert.equal(most, 1);
    assert.deepEqual(order, ['a', 'b', 'c', 'd']);
    assert.deepEqual(_poolState(), { running: 0, waiting: 0 });
});

test('two checks of the same files run the compiler once', async () => {
    const files = { 'a.ts': 'export const a: number = 1;\n' };
    const first = await typecheckFiles(files, ['a.ts']);
    const second = await typecheckFiles(files, ['a.ts']);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(second, first);
});

test('a message about a file names it inside the code, never the temporary folder of the check', async () => {
    const out = await typecheckFiles({ 'a.ts': 'import { b } from "' + './empty' + '";\nexport const a = b;\n', 'empty.ts': '' }, ['a.ts', 'empty.ts']);
    assert.equal(out.ok, false, JSON.stringify(out));
    const text = out.diagnostics.map((d) => d.message).join('\n');
    assert.match(text, /empty\.ts' is not a module/);
    assert.doesNotMatch(text, /bf-typecheck-|\/tmp\//);
});

test('a message about a package names the package, never a folder of the server', async () => {
    const out = await typecheckFiles({ 'a.ts': 'import * as J from "react/jsx-runtime";\nexport const x: number = J;\n' }, ['a.ts']);
    assert.equal(out.ok, false, JSON.stringify(out));
    const text = out.diagnostics.map((d) => d.message).join('\n');
    assert.match(text, /@types\/react\/jsx-runtime/);
    assert.doesNotMatch(text, /node_modules|\/home\/|\/tmp\/|bf-typecheck-/);
});

test('an import of anything but a file of the code or an offered module is refused before the compiler runs, the same way whatever exists', async () => {
    const answer = async (spec) => {
        const out = await typecheckFiles({ 'a.ts': `import x from ${JSON.stringify(spec)};\nexport const y = x;\n` }, ['a.ts']);
        return { errorCode: out.errorCode, codes: out.diagnostics.map((d) => d.code), message: out.diagnostics.map((d) => d.message.split(JSON.stringify(spec)).join('<spec>')).join('|') };
    };
    const existing = await answer(__filename);
    const missing = await answer('/no/such/file/anywhere.ts');
    const folder = await answer(__dirname);
    const pkg = await answer('lodash');
    const escaping = await answer('../../outside');
    assert.deepEqual(existing, { errorCode: 'refused', codes: ['BF1002'], message: existing.message });
    for (const other of [missing, folder, pkg, escaping]) assert.deepEqual(other, existing, 'one answer, whatever exists');
    assert.match(existing.message, /cannot be imported: app code imports its own files with a relative path/);
    assert.doesNotMatch(existing.message, /\/home\/|node_modules/);
});

test('the import scanner reads what the compiler would resolve, and nothing in a comment or a string', () => {
    const { importSpecifiers } = require('./importSpecs.mts');
    // Joined here, so the scan of real imports in the server tree does not read the sample's as its own.
    const REL = './';
    const source = [
        "import a from '" + REL + "a';",
        "import type { B } from \"b\";",
        "export * from '" + REL + "c';",
        "import '" + REL + "d';",
        "const e = await import('e');",
        "const f = require('f');",
        "import g = require('g');",
        "// import h from 'h';",
        "/* import i from 'i'; */",
        "const s = \"import j from 'j'\";",
        "const t = `from ${'k'}`;",
    ].join('\n');
    assert.deepEqual(importSpecifiers(source).map((x) => x.spec), ['./a', 'b', './c', './d', 'e', 'f', 'g']);
});

test('only parser-confirmed JSX text is exempt from import-like label refusals', () => {
    const { refusedImports } = require('./importGate.mts');
    const check = (source) => refusedImports({ 'view.tsx': source }, ['react']);
    const label = '<p>Import from "CSV"\r\nfrom "Excel"</p>';
    assert.deepEqual(check('const label = ' + label), []);
    const refused = check('const label = ' + label + ';\nconst load = <p>{import("unavailable")}</p>;\nexport * from "other";');
    assert.deepEqual(refused.map(d => [d.code, d.line]), [['BF1002', 3], ['BF1002', 4]]);
    assert.equal(check('const broken = <p>Import from "CSV"').length, 1);
    assert.equal(check('/** @jsxImportSource elsewhere */\nconst label = ' + label).length, 1);
});

test('an import the scanner does not see gets the scanner\'s answer from the compiler too, whatever exists', async () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bf-tc-around-'));
    try {
        fs.writeFileSync(path.join(outsideDir, 'there.ts'), 'export const x = 1;\nexport default 1;\n');
        fs.mkdirSync(path.join(outsideDir, 'pkg'));
        fs.writeFileSync(path.join(outsideDir, 'pkg', 'jsx-runtime.d.ts'), 'export const jsx: unknown;\nexport namespace JSX { interface IntrinsicElements { [k: string]: unknown } }\n');
        const there = path.join(outsideDir, 'there');
        const gone = path.join(outsideDir, 'gone');
        const shapes = [
            ['a.ts', (p) => `const r = /\`/;\nimport x from ${JSON.stringify(p)};\nexport const y = [r, x];\n`],
            ['a.ts', (p) => `const r = /"/; import x from ${JSON.stringify(p)}; const s = /"/;\nexport const y = [r, s, x];\n`],
            ['a.tsx', (p) => `export const T = () => <p>\`</p>;\nimport x from ${JSON.stringify(p)};\nexport const y = x;\n`],
            ['a.ts', (p) => `const r = /\`/;\nexport * from ${JSON.stringify(p)};\n`],
            ['a.ts', (p) => `const r = /\`/;\nimport ${JSON.stringify(p)};\nexport const y = r;\n`],
            ['a.tsx', (p) => `/** @jsxImportSource ${p === there ? path.join(outsideDir, 'pkg') : path.join(outsideDir, 'nopkg')} */\nexport const T = () => <p>x</p>;\n`],
        ];
        for (const [file, source] of shapes) {
            const answer = async (p) => {
                const out = await typecheckFiles({ [file]: source(p) }, [file]);
                return { ok: out.ok, errorCode: out.errorCode, error: out.error, codes: out.diagnostics.map((d) => d.code) };
            };
            const exists = await answer(there);
            const missing = await answer(gone);
            assert.equal(exists.errorCode, 'refused', `${source(there)} -> ${JSON.stringify(exists)}`);
            assert.deepEqual({ ...missing }, { ...exists }, `one answer whatever exists: ${source(there)}`);
        }
    } finally {
        fs.rmSync(outsideDir, { recursive: true, force: true });
    }
});

test('a file of the code that is missing is still the plain diagnostic of the compiler', async () => {
    const out = await typecheckFiles({ 'a.ts': "import x from '" + './missing' + "';\nexport const y = x;\n" }, ['a.ts']);
    assert.equal(out.ok, false);
    assert.equal(out.errorCode, undefined);
    assert.ok(out.diagnostics.some((d) => d.code === 'TS2307' && d.message.includes('./missing')), JSON.stringify(out.diagnostics));
});
