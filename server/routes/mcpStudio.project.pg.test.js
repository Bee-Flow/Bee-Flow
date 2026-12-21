'use strict';

/** A published, pre-project app can gain a typed control in the same editor through MCP.
 * Uses a local HTTP client, the application stores and the production TypeScript + Vite build. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { owner, connect, start } = require('../testUtils/studioMcpClients').studioMcpClients();
const apps = require('../stores/studioAppStore');
const { codeStore } = require('../stores/studioAppCode/index.mts');
const { canonicalizeAppDefinition } = require('../appStudio/canonicalize');
const { validateAppDefinition } = require('../appStudio/validate');
const { codeBuildRefusal } = require('../appStudio/code/publishGate.mts');

// Store an ordinary Studio save. No normalization is allowed in the later before/after comparison.
const original = canonicalizeAppDefinition({
    schemaVersion: 3, meta: { name: 'Invoices' }, theme: {}, homeScreenId: 'scr_home',
    screens: [{
        id: 'scr_home', name: 'Review', visibleToRoles: ['admin'], showInNav: true,
        sections: [{ id: 'sec_invoices', children: [
            { id: 'cmp_heading', type: 'heading', props: { text: 'Outstanding invoices' } },
            { id: 'cmp_review', type: 'button', props: { label: 'Review' }, onClick: 'act_review' },
        ] }],
    }, {
        id: 'scr_archive', name: 'Archive', showInNav: true, visibleToRoles: ['admin'],
        sections: [{ id: 'sec_archive', children: [{ id: 'cmp_archive', type: 'heading', props: { text: 'Archived invoices' } }] }],
    }],
    actions: { act_review: { kind: 'sequence', steps: [{ kind: 'toast', message: 'Reviewed', tone: 'info' }], onSuccess: { navigateTo: 'scr_archive' } } },
}).def;

async function publishedApp() {
    assert.equal(original.schemaVersion, 3);
    assert.deepEqual(validateAppDefinition(original).errors, []);
    const { id } = await apps.createStudioApp({ userId: owner, name: 'Invoices' });
    assert.ok((await apps.saveDefinition(id, owner, original)).ok);
    assert.ok(await apps.setStudioAppPublished(id, true, owner));
    const app = await apps.getStudioApp(id);
    assert.deepEqual(app.publishedDefinition, original);
    return app;
}

function commands(client, appId) {
    return async (name, args, isError = false) => {
        const response = await client.callTool({ name, arguments: { appId, ...args } }, undefined, { timeout: 240_000 });
        const text = response.content[0].text;
        assert.equal(response.isError, isError, text.slice(0, 1000));
        return JSON.parse(text);
    };
}

const counter = {
    name: 'InvoiceCounter', label: 'Invoice counter',
    source: [
        'import { useState } from "react";',
        'export default function InvoiceCounter() {',
        '    const [count, setCount] = useState<number>(0);',
        '    return <button onClick={() => setCount(count + 1)}>Count {count}</button>;',
        '}',
    ].join('\n'),
};

async function verifyOldControls(before, after) {
    const previous = before.definition;
    const def = after.definition;
    assert.equal(def.homeScreenId, previous.homeScreenId);
    assert.deepEqual(def.actions, previous.actions);
    assert.deepEqual(def.screens.map(s => s.id), previous.screens.map(s => s.id));
    assert.deepEqual(def.screens[1], previous.screens[1]);
    assert.deepEqual(def.roles, previous.roles);
    assert.deepEqual(def.theme, previous.theme);
    assert.deepEqual(def.screens[0].visibleToRoles, ['admin']);
    const controls = def.screens[0].sections[0].children;
    assert.deepEqual(controls.slice(0, 2), previous.screens[0].sections[0].children);
    assert.equal(controls[2].type, 'code_component');
    assert.equal(controls[2].props.component, counter.name);
    assert.ok(def.schemaVersion > original.schemaVersion);
    assert.deepEqual(after.publishedDefinition, before.publishedDefinition);
    assert.equal(after.publishedVersion, before.publishedVersion);
    assert.equal(await codeBuildRefusal({ appId: before.id, ownerId: owner, def, localeOf: async () => 'en' }), null);
}

test('without feature variables an old published app accepts TSX through MCP and retains its live version after a broken edit', async () => {
    delete process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED;
    delete process.env.STUDIO_APP_CODE_ENABLED;
    await start();
    const before = await publishedApp();
    const call = commands(await connect('write'), before.id);
    await call('app_code_list', {});
    assert.deepEqual((await apps.getStudioApp(before.id)).definition, original, 'opening the project does not migrate it');
    const created = await call('app_code_component', counter);
    assert.equal(created.build.status, 'ok', JSON.stringify(created.build.diagnostics));
    await call('app_add_components', {
        parentId: 'sec_invoices', components: [{ type: 'code_component', props: { component: counter.name } }],
    });
    const after = await apps.getStudioApp(before.id);
    await verifyOldControls(before, after);
    const path = created.path;
    const saved = await codeStore().readFile(before.id, path);
    assert.match(saved.text, /useState<number>/);
    const reconnect = commands(await connect('write'), before.id);
    const read = await reconnect('app_code_read', { path });
    assert.equal(read.version, saved.fileVersion);
    assert.equal(read.fileVersion, saved.fileVersion);
    assert.equal(read.definitionVersion, after.definitionVersion);
    const rejected = await reconnect('app_code_edit', {
        path, version: read.version, edits: [{ find: 'count + 1', replace: '"invalid"' }],
    }, true);
    assert.equal(rejected.build.status, 'failed');
    assert.ok(rejected.build.diagnostics.some(d => d.code.startsWith('TS')));
    assert.equal((await codeStore().readFile(before.id, path)).text, saved.text);
    const kept = await apps.getStudioApp(before.id);
    assert.deepEqual(kept.definition, after.definition);
    assert.deepEqual(kept.publishedDefinition, original);
});
