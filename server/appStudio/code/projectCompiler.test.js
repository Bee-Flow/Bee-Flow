'use strict';
/** End-to-end project tests. All sources are synthetic. No network, server or browser is needed. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { buildAppCode, expectedBuildId, pinOf } = require('./buildWorker.mts');
const { pgliteCodeStore } = require('./code.testkit.mts');
const { codeBuildRefusal } = require('./publishGate.mts');
const { sha256Of } = require('../../stores/studioAppCode/codeStore.mts');
const { frameModules } = require('./vendorPackage.mts');
const { codeFileRefusal } = require('./projectFiles.mts');

const definition = { codeComponents: { Home: { label: 'Home', entry: 'Home.tsx' } } };
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X2NDWQAAAABJRU5ErkJggg==';
const later = (text) => `import picture from "@/assets/pixel.png";
import styles from './Later.module.css';
export default function Later() { return <article className={styles.later}>${text}<img src={picture} /></article>; }`;

const files = {
    'Home.tsx': `import { lazy, useMemo, type ComponentType } from 'react';
import { z } from 'zod';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Card } from '@/parts';
import type { Title } from '@/types/title';
import settings from '@/data/settings.json';
import styles from "./Home.module.css";
import './main.css';
import logo from '@/assets/logo.svg';
const names = import.meta.glob<string>('@/names/*.ts', { eager: true, import: 'default' });
const pages = import.meta.glob<{default: ComponentType}>(['./pages/*.tsx', '!./pages/Hidden.tsx']);
const Deferred = lazy(() => import('@/pages/Later'));
function useTitle(): Title {
    return useMemo(() => ({ text: z.string().parse(settings.title), kind: 'label' }), []);
}
export default function Home() {
    const title = useTitle();
    return <main className={styles.home}><Card value={title} /><img src={logo} />
        {Object.values(names).join('-')}{typeof useVirtualizer}{import.meta.env.MODE}</main>;
}
Home.deferred = Deferred;
Home.pages = pages;
Home.open = () => import('@/pages/Later');`,
    'types/title.d.ts': "export type Title = {kind:'label'; text:string} | {kind:'count'; amount:number};",
    'parts/index.tsx': `import type { Title } from "../types/title";
export function Card<T extends Title>({value}: {value:T}) {
    return <h1>{value.kind === 'label' ? value.text : value.amount}</h1>;
}`,
    'pages/Later.tsx': later('First'),
    'pages/Hidden.tsx': 'export default () => <aside>hidden</aside>;',
    'names/a.ts': 'export default "local-name";',
    'data/settings.json': '{"title":"Project title"}',
    'assets/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 1L4 5"/></svg>',
    'assets/pixel.png': image,
    'assets/local.woff2': 'data:font/woff2;base64,d09GMgABAA==',
    'main.css': '@import "./palette.css"; @font-face { font-family: Local; src: url(@/assets/local.woff2); }',
    'palette.css': ':root { --ink: blue; }',
    'Home.module.css': '.home { color: var(--ink); background: url(./assets/logo.svg); }',
    'pages/Later.module.css': '.later { color: red; }',
};

let kit;
before(async () => {
    kit = await pgliteCodeStore();
    await kit.query(`INSERT INTO studio_apps (id, user_id)
        VALUES ('app_exact_entry', 'u_owner'), ('app_jsx_import', 'u_owner'), ('app_module_await', 'u_owner'),
            ('app_jsx_label', 'u_owner')`);
});
after(async () => kit.close());

const build = (appId, opts) => buildAppCode({ appId, def: definition, orgId: 'org_a', userId: 'u_owner', store: kit.store, ...opts });
const gate = (def, dataModel = {}) => codeBuildRefusal({ appId: 'app_a', ownerId: 'u_owner', def, dataModel, store: kit.store, localeOf: async () => 'en' });
const read = async (appId, hash) => (await kit.store.getBlob(appId, hash)).toString('utf8');
const cssOf = (code) => Buffer.from(code.split('\n/*__bf_styles_base64__:')[1].split('*/')[0], 'base64').toString();
const jsOf = (code) => code.split('\n/*__bf_styles_base64__:')[0];

async function artifact(appId, outcome) {
    assert.equal(outcome.status, 'ok', JSON.stringify(outcome.diagnostics));
    const row = await kit.store.getBuild(appId, outcome.buildId);
    const code = await read(appId, row.artifacts.bundle);
    const manifest = JSON.parse(await read(appId, row.artifacts.manifest));
    const map = JSON.parse(await read(appId, row.sourcemaps.bundle));
    const frame = {
        module: { exports: {} },
        require: (id) => {
            assert.ok(frameModules().includes(id) && id !== 'zod', id);
            return require(id);
        },
    };
    vm.runInNewContext(code, frame, { timeout: 1000 });
    return { row, code, manifest, map, Home: frame.module.exports.Home };
}

const render = (component) => renderToStaticMarkup(React.createElement(component));

test('the component props check uses the declared entry when a sibling has the same stem', async () => {
    const app = 'app_exact_entry';
    await kit.writeAll(app, {
        'Home.ts': 'export default function Sibling() { return null; }',
        'Home.tsx': 'export default function Home({ missing }: { missing: string }) { return <p>{missing}</p>; }',
    });
    const failed = await build(app);
    assert.equal(failed.status, 'failed');
    assert.ok(failed.diagnostics.some((d) => d.file === 'Home.tsx' && /default export.*missing/.test(d.message)), JSON.stringify(failed.diagnostics));

    await kit.writeAll(app, {
        'Home.ts': 'export default function Sibling({ missing }: { missing: string }) { return missing; }',
        'Home.tsx': 'export default function Home() { return <p>Declared entry</p>; }',
    });
    const { Home } = await artifact(app, await build(app));
    assert.equal(render(Home), '<p>Declared entry</p>');
});

test('the bundle selects the same JSX and JS substitutions as TypeScript', async () => {
    const app = 'app_jsx_import';
    await kit.writeAll(app, {
        'Home.tsx': `import jsx from './data.jsx';
import js from './data.js';
import plain from './plain.jsx';
import literal from './literal.jsx';
import folder from './folder.jsx';
const result: 'tsx:ts:plain:literal:folder' = \`\${jsx}:\${js}:\${plain}:\${literal}:\${folder}\`;
export default function Home() { return <p>{result}</p>; }`,
        'data.ts': 'export default "ts";',
        'data.tsx': 'export default "tsx";',
        'plain.ts': 'export default "plain";',
        'literal.jsx.ts': 'export default "literal";',
        'folder.jsx/index.ts': 'export default "folder";',
    });
    const { Home, manifest } = await artifact(app, await build(app));
    assert.equal(render(Home), '<p>tsx:ts:plain:literal:folder</p>');
    assert.deepEqual(manifest.imports['Home.tsx'], ['data.ts', 'data.tsx', 'folder.jsx/index.ts', 'literal.jsx.ts', 'plain.ts', 'react/jsx-runtime']);
});

test('reachable module-level await reports its project location while unused modules and async handlers build', async () => {
    const app = 'app_module_await';
    await kit.writeAll(app, {
        'Home.tsx': `import type { Label } from './data';
const label: Label = 'Ready';
export default function Home() {
    return <button onClick={async () => {
        for await (const value of [1]) await Promise.resolve(value);
    }}>{label}</button>;
}`,
        'data.ts': 'export const value =\n    await Promise.resolve(1);\nexport type Label = string;',
        'loop.ts': 'export {};\nif (true) {\n    for await (const value of [1]) void value;\n}',
    });
    const { Home, manifest } = await artifact(app, await build(app));
    assert.match(render(Home), /Ready/);
    assert.ok(!manifest.transformed.includes('data.ts'));
    assert.ok(!manifest.transformed.includes('loop.ts'));

    for (const [file, line, col] of [['data.ts', 2, 5], ['loop.ts', 3, 5]]) {
        await kit.writeAll(app, {
            'Home.tsx': `import './${file}'; export default function Home() { return null; }`,
        });
        const result = await build(app);
        assert.equal(result.status, 'failed');
        assert.deepEqual(result.diagnostics, [{
            file, line, col, code: 'BF2001', source: 'bundle',
            message: 'Top-level await is unsupported in app code. Move it into an async function or handler.',
        }]);
    }
});

test('import-like text in a JSX label is content while real imports remain checked', async () => {
    const app = 'app_jsx_label';
    const source = 'export default function Home() { return <p>Import from "CSV" or from "Excel"</p>; }';
    await kit.writeAll(app, { 'Home.tsx': source });
    const { Home } = await artifact(app, await build(app));
    assert.match(render(Home), /Import from .*CSV.* or from .*Excel/);
    await kit.writeAll(app, { 'Home.tsx': source + '\nimport "not-an-app-module";' });
    const failed = await build(app);
    assert.equal(failed.status, 'failed');
    assert.ok(failed.diagnostics.some(d => d.code === 'BF1002' && d.line === 2), JSON.stringify(failed.diagnostics));
});

test('the actual Vite and strict TS7 project bundles React, JSON, CSS, local assets, reviewed packages and eager and lazy globs', async () => {
    await kit.writeAll('app_a', files);
    const result = await build('app_a');
    const { code, manifest, map, Home } = await artifact('app_a', result);
    const version = (pkg) => require(pkg + '/package.json').version;
    for (const pkg of ['vite', 'typescript', 'react', 'react-dom', 'zod', '@tanstack/react-virtual', '@tanstack/virtual-core']) {
        assert.equal(manifest.dependencies[pkg], version(pkg));
    }
    assert.match(manifest.toolchain, /^typescript-7\..*\+vite-8\./);
    assert.equal(manifest.bundle, sha256Of(code));
    assert.equal(manifest.buildId, result.buildId);
    assert.equal(manifest.treeHash, result.treeHash);
    assert.ok(manifest.checked.includes('pages/Hidden.tsx'));
    assert.ok(manifest.checked.includes('types/title.d.ts'));
    assert.ok(manifest.checked.includes('pages/Later.module.d.css.ts'));
    assert.ok(!manifest.transformed.includes('pages/Hidden.tsx'));
    for (const file of ['Home.tsx', 'parts/index.tsx', 'pages/Later.tsx', 'names/a.ts', 'Home.module.css', 'assets/pixel.png', 'data/settings.json']) {
        assert.ok(manifest.transformed.includes(file), file);
    }
    assert.ok(manifest.imports['Home.tsx'].includes('pages/Later.tsx'));
    assert.deepEqual(manifest.imports['main.css'], ['assets/local.woff2', 'palette.css']);
    const chunks = Object.keys(manifest.files).filter((file) => file.startsWith('chunks/'));
    assert.ok(chunks.length > 1, 'separate Vite chunks');
    assert.equal(map.sections.length, chunks.length);
    assert.doesNotMatch(JSON.stringify({ manifest, code, map }), /bf-vite-|bf-typecheck-|node_modules\//);
    const css = cssOf(code);
    assert.equal(manifest.files['styles/project.css'].sha256, sha256Of(css));
    assert.equal(manifest.files['assets/assets/pixel.png'].sha256, sha256Of(Buffer.from(image.split(',')[1], 'base64')));
    assert.match(css, /--ink: blue/);
    assert.ok(css.includes(files['assets/local.woff2']));
    assert.match(css, /data:image\/svg\+xml;base64/);
    const markup = render(Home);
    assert.match(markup, /<h1>Project title<\/h1>/);
    assert.match(markup, /bf_.*_home/);
    assert.match(markup, /local-namefunctionproduction/);
    assert.deepEqual(Object.keys(Home.pages), ['./pages/Later.tsx']);
    const loaded = await Home.pages['./pages/Later.tsx']();
    assert.equal(loaded.default, (await Home.open()).default);
    assert.ok(render(loaded.default).includes(image));
    const def = { ...definition, code: pinOf(result) };
    assert.equal(await gate(def), null);
    assert.equal((await build('app_a')).cached, true);
    assert.equal((await gate({ ...def, code: { ...def.code, bundle: def.code.tree } })).body.code, 'code.build_stale');
});

test('CSS-only changes keep JS stable and a deferred module remains bound to its original revision', async () => {
    await kit.writeAll('app_a', files);
    const first = await artifact('app_a', await build('app_a'));
    await kit.writeAll('app_a', { 'pages/Later.module.css': '.later { color: green; }' });
    const updated = await artifact('app_a', await build('app_a'));
    assert.notEqual(updated.manifest.buildId, first.manifest.buildId);
    assert.equal(jsOf(updated.code), jsOf(first.code));
    assert.notEqual(cssOf(updated.code), cssOf(first.code));
    await kit.writeAll('app_a', { 'pages/Later.tsx': later('Second') });
    const next = await artifact('app_a', await build('app_a'));
    assert.match(render((await next.Home.open()).default), /Second/);
    assert.match(render((await first.Home.open()).default), /First/);
});

test('an unopened module and CSS keys are typechecked, the working publication survives, and a repair is reproducible', async () => {
    await kit.writeAll('app_a', files);
    const good = await build('app_a');
    const def = { ...definition, code: pinOf(good) };
    await kit.writeAll('app_a', { 'pages/Hidden.tsx': 'const label: string = false; export default () => <p>{label}</p>;', 'Home.module.css': '.renamed { color: green; }' });
    const red = await build('app_a');
    assert.equal(red.status, 'failed');
    assert.ok(red.diagnostics.some((d) => d.file === 'pages/Hidden.tsx' && d.code === 'TS2322'), JSON.stringify(red.diagnostics));
    assert.ok(red.diagnostics.some((d) => d.file === 'Home.tsx' && d.code === 'TS2339'));
    assert.equal(pinOf(red).bundle, undefined);
    assert.equal((await gate({ ...definition, code: pinOf(red) })).body.code, 'code.build_failed');
    assert.equal(await gate(def), null);
    const published = await artifact('app_a', good);
    assert.match(render(published.Home), /Project title/);
    await kit.writeAll('app_a', files);
    assert.equal((await build('app_a')).buildId, good.buildId);
    await kit.writeAll('app_b', files);
    const repeat = await artifact('app_b', await build('app_b'));
    assert.deepEqual(published.manifest, repeat.manifest);
    assert.equal(published.row.sourcemaps.bundle, repeat.row.sourcemaps.bundle);
    assert.equal(repeat.code, published.code);
});

test('user names never override the project configuration or declarations, binary files require the matching media type', () => {
    for (const name of ['package.json', 'folder/tsconfig.json', 'vite.config.ts', 'node_modules/demo.tsx', 'a.d.css.ts', 'a.d.png.ts', '.env', '../s.ts']) {
        assert.ok(codeFileRefusal(name, ''), name);
    }
    for (const [file, text] of Object.entries(files)) assert.equal(codeFileRefusal(file, text), null, file);
    assert.ok(codeFileRefusal('demo.woff2', image));
    assert.ok(codeFileRefusal('demo.png', image + '!!'));
    assert.ok(codeFileRefusal('demo.png', ''));
});

test('only active rule changes affect the build, a stale pin cannot be published', async () => {
    await kit.writeAll('app_a', files);
    const def = { ...definition, code: pinOf(await build('app_a')) };
    const draft = { businessRules: { draft: [{ id: 'draft' }] } };
    const next = { businessRules: { active: { version: 2, rules: [{ id: 'active' }] } } };
    assert.equal(expectedBuildId(def, draft), def.code.build);
    assert.notEqual(expectedBuildId(def, next), def.code.build);
    assert.equal((await gate(def, next)).body.code, 'code.build_stale');
    assert.equal(await gate(def, draft), null);
});
