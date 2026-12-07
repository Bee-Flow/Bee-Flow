'use strict';

process.env.NODE_ENV = 'test';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const webpageStore = require('../../stores/webpageStore');
const { buildSidePanelWebpageContext } = require('./sidePanelWebpageContext');

const OWNER = 'u1';
let fx;
beforeEach(() => {
    fx = {
        page: { id: 'wp1', userId: OWNER, name: 'Sales board', settings: {} },
        readable: true,
        slots: { html: '', css: '', js: '' },
        slotsThrow: false,
        extras: [],
    };
    Object.assign(webpageStore, {
        getWebpageRaw: async (id) => (id === fx.page.id ? fx.page : null),
        slotsAreReadable: () => fx.readable,
        readAllSlots: async () => { if (fx.slotsThrow) throw new Error('storage down'); return fx.slots; },
        listExtraFiles: async () => fx.extras.map(({ path, isText = true }) => ({ path, isText })),
        readExtraFile: async ({ path }) => {
            const f = fx.extras.find((e) => e.path === path);
            return f ? { meta: { path, isText: true }, text: f.text } : null;
        },
    });
});

const build = () => buildSidePanelWebpageContext({ id: 'wp1' }, OWNER);

test('a React page is described from its src/ files, never as empty', async () => {
    fx.page.settings = { framework: 'react-mui' };
    fx.extras = [
        { path: 'src/App.jsx', text: 'export default function App() { return <h1>Pipeline</h1>; }' },
        { path: 'src/logo.png', isText: false },
    ];
    const ctx = await build();
    assert.doesNotMatch(ctx, /it's empty/);
    assert.match(ctx, /React \+ Material UI page/);
    assert.match(ctx, /--- src\/App\.jsx ---/);
    assert.match(ctx, /<h1>Pipeline<\/h1>/);
    assert.doesNotMatch(ctx, /src\/logo\.png/);
    assert.doesNotMatch(ctx, /Use webpage tools \(if available\) to modify it/);
});

test('a React page without src/ files says so', async () => {
    fx.page.settings = { framework: 'react-mui' };
    const ctx = await build();
    assert.match(ctx, /has no src\/ files yet/);
    assert.doesNotMatch(ctx, /it's empty/);
});

test('files that cannot be read are not reported as an empty page', async () => {
    fx.readable = false;
    assert.match(await build(), /could not be loaded right now/);
    fx.readable = true;
    fx.slotsThrow = true;
    const ctx = await build();
    assert.match(ctx, /could not be loaded right now/);
    assert.doesNotMatch(ctx, /it's empty/);
});

test('a plain page keeps its three files, and an empty one is still called empty', async () => {
    fx.slots = { html: '<h1>Hi</h1>', css: '', js: '' };
    const ctx = await build();
    assert.match(ctx, /--- index\.html ---/);
    assert.match(ctx, /Use webpage tools \(if available\) to modify it/);
    fx.slots = { html: '', css: '', js: '' };
    assert.match(await build(), /it's empty/);
});
