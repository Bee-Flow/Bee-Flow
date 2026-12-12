import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { addedLines, lineHits, main, tokens, treeFindings } from './check-neutral-names.mjs';

// The forbidden terms are assembled at run time from character codes, so this file never spells them.
const word = (...codes) => String.fromCharCode(...codes);
const PRODUCT_A = word(80, 111, 119, 101, 114); // first word of a two-word product name
const PRODUCT_B = word(66, 73); // its second word
const PRODUCT_LANG = word(68, 65, 88); // a formula language
const FUNCTION = word(67, 65, 76, 67, 85, 76, 65, 84, 69); // one of its functions, upper case

function repo() {
    const dir = mkdtempSync(path.join(tmpdir(), 'neutral-names-'));
    const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
    run('init', '-q', '-b', 'main');
    run('config', 'user.email', 't@example.com');
    run('config', 'user.name', 't');
    const write = (file, text) => {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        writeFileSync(path.join(dir, file), text);
    };
    const capture = () => {
        const errors = [];
        const logs = [];
        return { errors, logs, log: { log: (m) => logs.push(m), error: (m) => errors.push(m) } };
    };
    return { dir, run, write, capture, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test('tokens split on separators, case changes and digits', () => {
    assert.deepEqual(tokens('fooBar_baz-qux.v2 HTTPServer'), ['foo', 'Bar', 'baz', 'qux', 'v', '2', 'HTTP', 'Server']);
});

test('lineHits: a two-word name in every spelling, a short name, and a function name only in upper case', () => {
    const spellings = [
        `${PRODUCT_A} ${PRODUCT_B}`,
        `${PRODUCT_A}${PRODUCT_B}Report`,
        `${PRODUCT_A.toLowerCase()}_${PRODUCT_B.toLowerCase()}`,
        `${PRODUCT_A.toLowerCase()}-${PRODUCT_B.toLowerCase()}`,
        `${PRODUCT_A.toLowerCase()}${PRODUCT_B.toLowerCase()}`,
    ];
    for (const s of spellings) assert.equal(lineHits(`const x = '${s}';`).length, 1, s);
    assert.equal(lineHits(`a ${PRODUCT_LANG.toLowerCase()}Measure`).length, 1);
    assert.equal(lineHits(`${FUNCTION}(total)`).length, 1);
    assert.deepEqual(lineHits(`${FUNCTION.toLowerCase()} the total, MAX_${FUNCTION}_ROWS`), []);
    assert.deepEqual(lineHits(`${PRODUCT_A} of the total, power user`), []);
});

test('addedLines reads the new-side line numbers of a zero-context patch', () => {
    const patch = ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1,0 +2,2 @@', '+a', '+b', '@@ -9 +11 @@', '-c', '+d'].join('\n');
    assert.deepEqual([...addedLines(patch).get('x')], [2, 3, 11]);
});

test('a covered directory: a hit fails with file and line, a clean file passes, a missing directory passes', () => {
    const r = repo();
    try {
        r.write('README.md', 'x\n');
        r.run('add', '.');
        r.run('commit', '-q', '-m', 'base');
        let out = r.capture();
        assert.equal(main([], r.dir, out.log), 0, 'no covered directory exists yet');

        r.write('server/appStudio/warehouse/clean.mts', 'export const total = 1;\n');
        out = r.capture();
        assert.equal(main(['--base', 'HEAD'], r.dir, out.log), 0);

        r.write('server/appStudio/warehouse/model.mts', `// one\nexport const x = '${PRODUCT_A} ${PRODUCT_B}';\n`);
        r.write('server/i18n/defaults/en/studio_tests.js', `module.exports = { 'studio_tests.${PRODUCT_LANG.toLowerCase()}_hint': 'x' };\n`);
        out = r.capture();
        assert.equal(main(['--base', 'HEAD'], r.dir, out.log), 1);
        assert.equal(out.errors.length, 2);
        assert.ok(out.errors.some((m) => m.includes('server/appStudio/warehouse/model.mts:2:')), out.errors.join('\n'));
        assert.ok(out.errors.some((m) => m.includes('server/i18n/defaults/en/studio_tests.js:1:')), out.errors.join('\n'));
        assert.equal(treeFindings(r.dir).length, 2);

        r.write('server/appStudio/goLive/checks.mts', `export const step = '${PRODUCT_A.toLowerCase()}_${PRODUCT_B.toLowerCase()}';\n`);
        out = r.capture();
        assert.equal(main(['--base', 'HEAD'], r.dir, out.log), 1);
        assert.ok(out.errors.some((m) => m.includes('server/appStudio/goLive/checks.mts:1:')), out.errors.join('\n'));
        assert.equal(treeFindings(r.dir).length, 3);
    } finally {
        r.done();
    }
});

test('a registry file: an added line fails, an unchanged old line does not', () => {
    const r = repo();
    try {
        const file = 'server/core/dataEngine/dataModel/vocabularySince.js';
        r.write(file, `// old: ${FUNCTION}\nmodule.exports = {};\n`);
        r.run('add', '.');
        r.run('commit', '-q', '-m', 'base');
        const base = r.run('rev-parse', 'HEAD').trim();
        let out = r.capture();
        assert.equal(main(['--base', base], r.dir, out.log), 0, 'an old line is not new');

        r.write(file, `// old: ${FUNCTION}\nmodule.exports = {};\nexports.step = '${PRODUCT_A.toLowerCase()}${PRODUCT_B}';\n`);
        r.run('commit', '-qam', 'work');
        out = r.capture();
        assert.equal(main(['--base', base], r.dir, out.log), 1);
        assert.equal(out.errors.length, 1);
        assert.ok(out.errors[0].includes(`${file}:3:`), out.errors[0]);

        r.write('server/appStudio/componentSpecs/types/fresh.js', `// ${PRODUCT_LANG}\n`);
        out = r.capture();
        assert.equal(main(['--base', base], r.dir, out.log), 1);
        assert.ok(out.errors.some((m) => m.includes('componentSpecs/types/fresh.js:1:')), 'an untracked registry file counts as added');
    } finally {
        r.done();
    }
});

test('usage: --base without a revision or an unknown flag is exit 2', () => {
    const quiet = { log() {}, error() {} };
    assert.equal(main(['--base'], process.cwd(), quiet), 2);
    assert.equal(main(['--nope'], process.cwd(), quiet), 2);
});
