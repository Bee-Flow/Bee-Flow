'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { moduleProblem, alongside } = require('./projectStructure.mts');
const { projectMap, extraFiles } = require('./projectModules.mts');
const { codeFileProblem } = require('./codeTree.mts');
const { stampVisualSource } = require('./visualSource.mts');

const entry = 'components/Overview/index.tsx';
const lines = n => '// Another line\n'.repeat(n);

test('the assistant can keep tiny controls simple and must split large views on a module boundary', async () => {
    assert.equal(await moduleProblem(entry, '\n'.repeat(500) + lines(90)), null);
    assert.match(await moduleProblem(entry, lines(91)), /separate local module/);
    assert.match(await moduleProblem(entry, 'import React from "react";\n' + lines(92)), /separate local module/);
    for (const asset of ['./picture.svg', '@/data/labels.json', '../images/Logo.png']) {
        assert.match(await moduleProblem(entry, `import file from "${asset}"\n` + lines(93)), /separate local module/);
    }
    for (const spec of ['import "./View.module.css"', 'import Title from "./parts/Title"', 'import("@/lib/format")']) {
        assert.equal(await moduleProblem(entry, spec + '\n' + lines(159)), null);
        assert.match(await moduleProblem(entry, spec + '\n' + lines(160)), /Extract a smaller module/);
    }
    assert.match(await moduleProblem('app/Root.tsx', lines(92)), /separate local module/);
    assert.match(await moduleProblem('lib/format.ts', lines(201)), /201 non-empty lines/);
    assert.match(await moduleProblem('lib/format.ts', '// ' + '🎨'.repeat(3200)), /12803 UTF-8 bytes/);
    assert.match(await moduleProblem('styles/main.css', 'div {color: red}\n'.repeat(241)), /Extract/);
    assert.equal(await moduleProblem('assets/graph.svg', 'x'.repeat(50000)), null);
    assert.equal(await moduleProblem('data/regions.json', 'x'.repeat(50000)), null);
    assert.match(await moduleProblem('Everything.tsx', 'export {}'), /feature folder/);
});

test('Studio ids do not count as authored code and a legacy module may shrink without being rewritten at once', async () => {
    const source = 'export default function Overview(){return <ul>' + '<li>Title</li>'.repeat(220) + '</ul>}';
    const withIds = stampVisualSource(entry, source);
    assert.ok(withIds.length > 10 * 1024);
    assert.equal(await moduleProblem(entry, withIds), null);
    const previous = async () => lines(240);
    assert.equal(await moduleProblem(entry, lines(200), previous), null);
    assert.equal(await moduleProblem(entry, lines(120), previous), null);
    assert.match(await moduleProblem(entry, lines(241), previous), /Extract/);
    assert.match(await moduleProblem(entry, lines(92), async () => lines(91) + 'import "./Row"'), /local module/);
});

test('sibling paths stay beside the entry, absolute project folders stay put, invalid segments are never collapsed', () => {
    assert.deepEqual(extraFiles([{ path: './parts/Row.tsx', text: 'a' }, { path: 'lib/sort.ts', text: 'b', version: 3 }], entry),
        [{ path: 'components/Overview/parts/Row.tsx', text: 'a', version: 0 }, { path: 'lib/sort.ts', text: 'b', version: 3 }]);
    for (const path of ['./../sibling.ts', './/sibling.ts', './../x.ts', './.secret.ts', '././sibling.ts']) {
        assert.ok(codeFileProblem(alongside(entry, path), 'export {}'));
    }
    assert.equal(extraFiles([{ path: 'lib/a.ts', text: '', version: -1 }], entry), null);
});

test('the project map pages a large tree predictably and narrows a folder without inspecting file contents', () => {
    const def = { codeComponents: { Overview: { entry } } };
    const paths = [entry, 'components/Overview/parts/Row.tsx', 'components/OverviewExtra/index.tsx',
        ...Array.from({ length: 150 }, (_, n) => 'lib/item' + n + '.ts')];
    const files = paths.map(path => ({ path, size: 15, origin: 'ai', fileVersion: 1, text: 'private sample' }));
    const first = projectMap(files, def, {});
    assert.equal(first.nextOffset, 60);
    assert.equal(first.total, paths.length);
    assert.deepEqual(first.folders, [{ path: 'components/', count: 3 }, { path: 'lib/', count: 150 }]);
    assert.deepEqual(first.components, [{ name: 'Overview', entry }]);
    assert.ok(!JSON.stringify(first).includes('private sample'));
    const second = projectMap([...files].reverse(), def, { offset: first.nextOffset });
    const third = projectMap(files, def, { offset: second.nextOffset });
    assert.equal(third.nextOffset, undefined);
    assert.deepEqual([...first.files, ...second.files, ...third.files].map(f => f.path), paths.sort());
    const row = projectMap(files, def, { folder: 'components/Overview', search: 'row' });
    assert.equal(row.files.length, 1);
    assert.equal(row.total, 1);
    assert.equal(row.files[0].path, 'components/Overview/parts/Row.tsx');
    assert.equal(projectMap(files, def, { folder: 'components/Overview' }).total, 2);
});
