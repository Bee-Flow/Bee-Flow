'use strict';
/**
 * Compile, reload, edit and render from a fresh PGlite code store.
 * Always check completeness, cache behaviour and correct rendering in CI. To enforce
 * the local latency/RSS budgets on the baseline host, run this file in isolation:
 * cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js appStudio/code/projectScale.test.js --budgets
 *
 * Pre-Vite baseline on the same host, Node 22.23.5, TS 7.0.2 (cold / cached / edit).
 *   3 files: 205 / 2 / 82 ms, peak 61,400 KiB for tsc and 21,048 KiB for esbuild.
 * 650 files: 989 / 34 / 960 ms, peak 76,448 KiB for tsc and 58,108 KiB for esbuild.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { pgliteCodeStore, TIMELINE_FILES, timelineApp, ORDERS_MODEL } = require('./code.testkit.mts');
const { readVisualBundle, visualParts } = require('../../shared/appDefinition/visualBundle.mts');
const { stampVisualSource } = require('./visualSource.mts');
const { buildAppCode } = require('./buildWorker.mts');

const enforce = process.argv.includes('--budgets');
const memoryKb = 512 * 1024;
const sequence = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

function scaleProject() {
    const files = { 'theme.css': 'main { padding: 8px; }' };
    const codeComponents = {};
    const screens = [];
    for (let i = 0; i < 500; i++) files[`lib/m${i}.ts`] = `export const m${i} = ${i};`;
    for (let i = 0; i < 100; i++) {
        const ids = sequence(5, (k) => `m${5 * i + k}`);
        const imports = ids.map((id) => `import { ${id} } from "../lib/${id}";`);
        files[`parts/C${i}.tsx`] = [...imports, `export function C${i}() { return <p>{${ids.join('+')}}</p> }`].join('\n');
    }
    for (let i = 0; i < 50; i++) {
        const name = 'Screen' + i;
        const entry = 'screens/' + name + '.tsx';
        const ids = sequence(2, (k) => `C${2 * i + k}`);
        const imports = ids.map((id) => `import { ${id} } from "../parts/${id}";`);
        files[entry] = ['import "../theme.css";', ...imports, `export default function ${name}() { return <main><${ids[0]}/><${ids[1]}/></main> }`].join('\n');
        codeComponents[name] = { label: name, entry, visual: true };
        screens.push({ id: 's_' + i, name, sections: [{ children: [{ id: 'p_' + i, type: 'code_component', props: { component: name } }] }] });
    }
    for (const [file, text] of Object.entries(files)) files[file] = stampVisualSource(file, text);
    return { files, def: { codeComponents, screens }, fixture: 'Screen45', edit: { 'lib/m450.ts': 'export const m450 = 451;' }, budget: 5000 };
}

function smallProject() {
    const edit = { 'lib/sum.ts': TIMELINE_FILES['lib/sum.ts'].replace('a + b', 'a + b + 1') };
    return { files: TIMELINE_FILES, def: timelineApp(), fixture: 'OrderTimeline', edit, budget: 3000 };
}

function samplePeaks(peaks) {
    try {
        const pids = fs.readFileSync(`/proc/self/task/${process.pid}/children`, 'utf8').trim().split(' ');
        for (const pid of pids.filter(Boolean)) {
            const processStatus = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
            const name = processStatus.match(/Name:\s*(\S+)/)?.[1];
            const kb = Number(processStatus.match(/VmHWM:\s*(\d+)/)?.[1]);
            if (name && kb) peaks[name] = Math.max(peaks[name] || 0, kb);
        }
    } catch {
        // Linux only. A worker can also exit between the two reads.
    }
}

async function measure(t, store, appId, project, step) {
    const peaks = {};
    const timer = process.platform === 'linux' ? setInterval(() => samplePeaks(peaks), 5) : null;
    const start = performance.now();
    const result = await buildAppCode({ appId, userId: 'owner', orgId: 'org_a', def: project.def, dataModel: ORDERS_MODEL, store })
        .finally(() => clearInterval(timer));
    const elapsed = Math.round(performance.now() - start);
    assert.equal(result.status, 'ok', JSON.stringify(result.diagnostics));
    assert.equal(result.cached, step === 'repeat');
    const beforeRender = performance.now();
    const code = await store.getBlob(appId, result.bundle);
    const frame = { module: { exports: {} }, require: (id) => { assert.equal(id, 'react/jsx-runtime'); return require('react/jsx-runtime'); } };
    vm.runInNewContext(code.toString('utf8'), frame, { timeout: 1000 });
    const components = frame.module.exports;
    assert.equal(Object.keys(components).length, Object.keys(project.def.codeComponents).length);
    const html = renderToStaticMarkup(React.createElement(components[project.fixture], { title: 'Preview', orders: [{ id: 'item', amount: 12, name: 'Order' }] }));
    const firstRender = Math.round(performance.now() - beforeRender);
    const row = await store.getBuild(appId, result.buildId);
    const manifest = JSON.parse((await store.getBlob(appId, row.artifacts.manifest)).toString('utf8'));
    const names = Object.keys(project.files).sort();
    assert.deepEqual(manifest.transformed, names);
    const checked = new Set(manifest.checked);
    const modules = names.filter(file => !file.endsWith('.css'));
    assert.ok(modules.every((file) => checked.has(file)));
    const style = manifest.files['styles/project.css']?.sha256;
    if (style) {
        const { catalog } = readVisualBundle(code.toString('utf8'));
        const parts = visualParts(catalog, project.fixture);
        assert.equal(parts.filter(p => p.tag === 'p').length, 2);
    }
    const { typescript, react, vite, '@vitejs/plugin-react': plugin } = manifest.dependencies;
    t.diagnostic(JSON.stringify({ node: process.version, typescript, react, vite, plugin, files: names.length, modules: modules.length, step, buildMs: elapsed, firstRenderMs: firstRender, peakKb: peaks, bundleBytes: code.length }));
    if (enforce) {
        assert.ok(elapsed < (step === 'repeat' ? 500 : project.budget), `${step} took ${elapsed} ms`);
        for (const [name, peak] of Object.entries(peaks)) assert.ok(peak < memoryKb, `${name} used ${peak} KiB`);
    }
    return { build: result.buildId, html, style };
}

test('small and 50-screen projects check all files, cache successful builds and reflect a single edited dependency', async (t) => {
    const kit = await pgliteCodeStore();
    try {
        for (const [appId, project] of [['app_a', smallProject()], ['app_b', scaleProject()]]) {
            await kit.writeAll(appId, project.files);
            const first = await measure(t, kit.store, appId, project, 'first');
            const cached = await measure(t, kit.store, appId, project, 'repeat');
            assert.deepEqual(cached, first);
            await kit.writeAll(appId, project.edit);
            const edited = await measure(t, kit.store, appId, project, 'edit');
            assert.notEqual(edited.build, first.build);
            assert.notEqual(edited.html, first.html);
            if (project.files['theme.css']) {
                assert.ok(first.style);
                assert.equal(edited.style, first.style);
                await kit.writeAll(appId, { 'theme.css': 'main { padding: 16px; }' });
                const styled = await measure(t, kit.store, appId, project, 'css');
                assert.notEqual(styled.build, edited.build);
                assert.notEqual(styled.style, edited.style);
                assert.equal(styled.html, edited.html);
            }
        }
    } finally {
        await kit.close();
    }
});
