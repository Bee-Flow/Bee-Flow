'use strict';

// A conventional app can change its menu in one operation even without the project runtime.
process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '0';
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { scriptBuilderModel, eventsOf } = require('../../../testUtils/builderStreamModel');
const { useBuilderOrg, OWNER } = require('../../../testUtils/studioAppBuilders');
const org = useBuilderOrg();
const { script, seen, call, say } = scriptBuilderModel();
const apps = require('../../../stores/studioAppStore');
const definition = require('../../../appStudio/componentSpecs').emptyDefinition('Portal');
const screenId = definition.homeScreenId;
let api, appId;

before(async () => {
    appId = await org.setup({ definition });
    const mount = express.Router();
    mount.use('/builder', require('../appStudioBuilder'));
    api = org.serve(mount);
}, { timeout: 60_000 });
afterEach(() => { script.length = seen.length = 0; });
after(() => org.close());

async function menuTurn(...steps) {
    const before = await apps.getStudioApp(appId);
    script.push(...steps, say('Checked the menu.'));
    const res = await api.call('POST', '/api/studio-apps/builder/stream', {
        user: OWNER, body: { appId, message: 'Adjust my app menu.' },
    });
    assert.equal(res.status, 200);
    const events = eventsOf(res.text);
    const data = key => events.filter(e => e.event === key).map(e => e.data);
    const after = await apps.getStudioApp(appId);
    return { data, before, after };
}

test('editing the label, appearance and groups together creates one undoable change', async () => {
    const { data, before, after } = await menuTurn(
        call('label', 'app_update_screen', { screenId, menuLabel: 'Start here', description: 'First steps', icon: 'Home' }),
        call('style', 'app_set_shell', { style: 'sidebar', appearance: { showSearch: true, showSingle: true, side: 'right' } }),
        call('groups', 'app_set_nav_groups', { groups: [{ label: 'Work', screens: [screenId] }] })
    );
    assert.deepEqual(data('error'), []);
    assert.deepEqual(data('draft').map(e => e.version), [before.definitionVersion + 1]);
    assert.equal(after.definitionVersion, before.definitionVersion + 1);
    assert.equal(after.definition.screens[0].name, before.definition.screens[0].name);
    assert.equal(after.definition.screens[0].menuLabel, 'Start here');
    assert.equal(after.definition.nav.groups[0].label, 'Work');
    assert.equal(after.definition.nav.appearance.showSearch, true);
    assert.equal(after.definition.code, undefined);
});

test('a later invalid appearance leaves the previous menu and label intact', async () => {
    const { data, before, after } = await menuTurn(
        call('style', 'app_set_shell', { style: 'rail' }),
        call('label', 'app_update_screen', { screenId, menuLabel: 'New label' }),
        call('invalid', 'app_set_shell', { appearance: { sidebarWidth: 1000 } })
    );
    assert.deepEqual(data('draft'), []);
    assert.deepEqual(data('error').map(e => e.code), ['validation_failed']);
    assert.equal(after.definitionVersion, before.definitionVersion);
    assert.deepEqual(after.definition, before.definition);
});

test('the editor receives one plain answer after saving, without interim tool narration', async () => {
    const summary = 'I made the menu smaller in your draft. Try it in Preview.';
    const { data } = await menuTurn(
        onEvent => {
            onEvent('text', { text: 'I need to edit internal/controls.tsx now.' });
            call('style', 'app_set_shell', { appearance: { density: 'compact' } })(onEvent);
        },
        call('finish', 'app_finalize', { summary })
    );
    assert.deepEqual(data('error'), []);
    assert.deepEqual(data('message').map(m => m.content), [summary]);
    assert.equal(data('draft').length, 1);
    assert.ok(seen[1].text.includes('internal/controls.tsx'), 'the adapter still has its own preceding message');
});

test('a summary is never announced if the last pending change fails validation', async () => {
    const summary = 'I adjusted all the labels.';
    const { data } = await menuTurn(
        call('label', 'app_update_screen', { screenId, menuLabel: 'Pending' }),
        call('invalid', 'app_set_shell', { appearance: { sidebarWidth: -10 } }),
        call('finish', 'app_finalize', { summary })
    );
    assert.equal(data('draft').length, 0);
    assert.equal(data('error')[0]?.code, 'validation_failed');
    assert.ok(!data('message').some(m => m.content.includes(summary)));
});

test('a question still receives its answer without turning it into a claim of a saved change', async () => {
    const { data, before, after } = await menuTurn(call('list', 'app_find_nodes', { type: 'heading' }));
    assert.deepEqual(data('message').map(m => m.content), ['Checked the menu.']);
    assert.equal(after.definitionVersion, before.definitionVersion);
});

test('a saved menu gets concrete guidance even when a smaller model omitted its summary', async () => {
    const { data } = await menuTurn(
        call('style', 'app_set_shell', { appearance: { sidebarWidth: 319 } }),
        call('finish', 'app_finalize', {})
    );
    assert.equal(data('draft').length, 1);
    assert.match(data('message').at(-1).content, /menu.*(phone|telefoon)/i);
});
