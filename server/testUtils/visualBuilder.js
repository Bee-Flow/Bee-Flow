// @typecheck strict
'use strict';

/** Conversation to storage, with real compilation, auth gates, sessions,
 * transactions and test runner. Only model replies and browser rendering
 * are scripted. No real account or external connection is involved. */
process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
const { before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { scriptBuilderModel, eventsOf } = require('./builderStreamModel');
const { useBuilderOrg, OWNER } = require('./studioAppBuilders');
const { script, seen, call, say } = scriptBuilderModel();
const org = useBuilderOrg();
const apps = require('../stores/studioAppStore');
const { defaultCodeStore } = require('../appStudio/code/codeTree.mts');
const { _setComponentRenderer } = require('../appStudio/appTests/kinds/component.mts');
const { _setRenderer } = require('../appStudio/code/codeRender.mts');
const { defaultStore } = require('../appStudio/appTests/runTests.mts');

/** @typedef {ReturnType<typeof eventsOf>} Events */
/** @type {ReturnType<typeof org.serve>} */
let api;
let appId = '', home = '', path = '';
/** @type {NonNullable<Awaited<ReturnType<typeof apps.getStudioApp>>>} */
let original;
/** @type {typeof original.definition} */
let seed;
/** @type {import('../stores/studioAppCode/codeStore.mts').CodeFile & { text: string }} */
let file;
/** @type {(() => void) | null} */
let onClose;
const saved = async () => {
    const app = await apps.getStudioApp(appId);
    assert.ok(app);
    return app;
};
const read = async () => {
    const current = await defaultCodeStore().readFile(appId, path);
    assert.ok(current);
    return current;
};
/** @param {Events} events @param {string} name */
const event = (events, name) => events.filter(e => e.event === name).map(e => e.data);
/** @param {string} find @param {string} replace */
const edits = (find, replace, version = file.fileVersion) => ({ path, version, edits: [{ find, replace }] });
/** @param {string} id */
function toolResult(id) {
    const round = seen.at(-1);
    assert.ok(round, 'no model round');
    const messages = JSON.parse(round.text);
    const content = messages.find((/** @type {{ tool_call_id?: string }} */ m) => m.tool_call_id === id)?.content;
    assert.ok(content, 'no result for ' + id);
    return JSON.parse(content.replace(/^<app-data [^>]+>\n|\n<\/app-data>$/g, ''));
}

const first = () => call('first', 'app_code_edit', edits('Initial', 'Interim'));
/** @param {{ index: number, target: string } | null} interaction */
function preview(interaction) {
    return {
        ok: true, png: Buffer.from('preview'), dataUrl: 'data:image/png;base64,AA==', width: 800, height: 600,
        code: { drawn: { ok: true }, text: 'Count: 4', calls: [], interaction },
    };
}
/** @param {string} id @param {object[]} journey */
const check = (id, journey, viewport = 'desktop') => call(id, 'app_code_render', { component: 'Badge', journey, viewport });
const retitle = () => call('title', 'app_update_screen', { screenId: home, name: 'Updated screen' });

/** @param {...import('./builderStreamModel').ScriptStep} steps */
async function request(...steps) {
    script.push(...steps);
    const res = await api.call('POST', '/api/studio-apps/builder/stream', {
        user: OWNER, body: { appId, message: 'Adjust the selected interface.' },
    });
    assert.equal(res.status, 200);
    return eventsOf(res.text);
}

/** @param {Events} events @param {typeof original} previous */
function accepted(events, previous) {
    assert.deepEqual(event(events, 'error'), [], JSON.stringify(event(events, 'tool_call').map(s => s.error)));
    const drafts = event(events, 'draft');
    assert.equal(drafts.length, 1, JSON.stringify(event(events, 'tool_call').map(s => s.error)));
    assert.equal(drafts[0].version, previous.definitionVersion + 1);
    assert.ok(event(events, 'done').at(-1).finalized);
    return drafts[0].definition;
}

/** @param {Events} events */
async function unchanged(events, expected = 'validation_failed') {
    assert.deepEqual(event(events, 'draft'), []);
    assert.deepEqual(event(events, 'error').map(e => e.code), [expected]);
    assert.equal(event(events, 'done').at(-1).finalized, false);
    const current = await saved();
    assert.equal(current.definitionVersion, original.definitionVersion);
    assert.deepEqual(current.definition, original.definition);
    assert.deepEqual(await read(), file);
    const snapshot = await apps.getBuilderSession(appId, OWNER.id);
    assert.ok(!snapshot.continueToken);
    assert.equal(snapshot.lastValidation, null);
}

before(async () => {
    _setRenderer(async () => ({ ok: false, code: 'no_renderer' }));
    const definition = require('../appStudio/componentSpecs').emptyDefinition('Test app');
    home = definition.homeScreenId;
    appId = await org.setup({ definition });
    const mount = require('express').Router();
    mount.use((_req, res, next) => { res.once('close', () => onClose?.()); next(); });
    mount.use('/builder', require('../routes/ai/appStudioBuilder'));
    api = org.serve(mount);
    const empty = await saved();
    const title = () => call('rename', 'app_set_meta', { name: 'Interactive demo' });
    const theme = () => call('design', 'app_set_theme', { preset: 'midnight' });
    const rejected = await request(title(), theme(), call('bad', 'app_code_component', {
        name: 'Badge', source: 'export default function Badge(){const n: number = "broken";return <button>{n}</button>}',
    }), say('Finished.'));
    assert.equal(event(rejected, 'draft').length, 0, 'no partial title or theme after a broken first build');
    assert.deepEqual((await saved()).definition, empty.definition);
    assert.equal((await saved()).definitionVersion, empty.definitionVersion);
    const response = await request(
        title(), theme(),
        call('create', 'app_code_component', {
            name: 'Badge', source: 'export default function Badge(){return <button data-bf-part="button">Initial</button>}',
        }),
        call('place', 'app_code_screen', { name: 'Look', component: 'Badge', screenId: home }),
        say('The screen is ready.'),
    );
    accepted(response, empty);
    seed = (await saved()).definition;
    path = seed.codeComponents.Badge.entry;
}, { timeout: 90_000 });

beforeEach(async () => {
    original = await saved();
    file = await read();
    assert.ok(file.text.includes('Initial'));
    seen.length = 0;
});

afterEach(async () => {
    script.length = 0;
    onClose = null;
    _setComponentRenderer();
    _setRenderer(async () => ({ ok: false, code: 'no_renderer' }));
    const current = await saved();
    if (!isDeepStrictEqual(seed, current.definition)) {
        const restored = await apps.saveDefinition(appId, OWNER.id, seed, { expectedVersion: current.definitionVersion });
        assert.ok(restored.ok);
    }
});
after(() => {
    _setRenderer();
    return org.close();
});

module.exports = {
    state: () => ({ appId, original, api, home, path, file }),
    setClose: (/** @type {() => void} */ fn) => { onClose = fn; },
    first, retitle, edits, saved, read, request, accepted, unchanged, event, toolResult, preview, check,
    script, seen, call, say, apps, OWNER, _setRenderer, _setComponentRenderer, defaultStore,
};
