'use strict';

// Exercise the real stream and saves for a conventional app, with a scripted model.
process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '0';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { useBuilderOrg, OWNER, ORG } = require('../../../testUtils/studioAppBuilders');
const { scriptBuilderModel, eventsOf } = require('../../../testUtils/builderStreamModel');
const org = useBuilderOrg();
const { call, say, script } = scriptBuilderModel();
const apps = require('../../../stores/studioAppStore');
const { emptyDefinition } = require('../../../appStudio/componentSpecs');
let api, buildId;

before(async () => {
    buildId = await org.setup({ definition: emptyDefinition('Build') });
    const router = require('express').Router();
    router.use('/builder', require('../appStudioBuilder'));
    api = org.serve(router);
}, { timeout: 60_000 });
after(() => org.close());

async function stream(body, ...rounds) {
    script.push(...rounds);
    const response = await api.call('POST', '/api/studio-apps/builder/stream', { user: OWNER, body });
    script.length = 0;
    assert.equal(response.status, 200);
    const events = eventsOf(response.text);
    const data = key => events.filter(e => e.event === key).map(e => e.data);
    assert.deepEqual(data('error'), []);
    return data;
}

const request = 'Use a narrow menu on the left.';
const proposal = { title: 'Navigation', summary: request, screens: [{ name: 'Home', purpose: 'Open the menu' }] };
const createApp = name => apps.createStudioApp({ userId: OWNER.id, organizationId: ORG, name, definition: emptyDefinition(name) });

function proposeAndEdit(onEvent) {
    onEvent('tool_use', { id: 'plan', name: 'app_propose_plan', input: proposal });
    call('late', 'app_set_shell', { style: 'sidebar' })(onEvent);
}

async function expectSaved(app, body) {
    const data = await stream({ appId: app.id, ...body },
        call('menu', 'app_set_shell', { style: 'rail' }),
        call('finish', 'app_finalize', { summary: 'The menu is narrower.' }));
    assert.equal(data('done')[0].finalized, true);
    assert.deepEqual(data('draft').map(e => e.version), [app.definitionVersion + 1]);
    const saved = await apps.getStudioApp(app.id);
    assert.equal(saved.definitionVersion, app.definitionVersion + 1);
    assert.equal(saved.definition.nav.style, 'rail');
}

for (const workMode of ['plan', 'describe']) {
    test(`${workMode} saves the decision card and refusals, then applies the approved change once`, async () => {
        const app = await createApp(workMode);
        const data = await stream({ appId: app.id, workMode, message: request }, onEvent => {
            onEvent('tool_use', { id: 'read', name: 'app_get_draft', input: {} });
            onEvent('tool_use', { id: 'early', name: 'app_set_shell', input: { style: 'rail' } });
            proposeAndEdit(onEvent);
        });
        assert.deepEqual(data('tool_call').map(e => e.ok), [true, false, true, false]);
        assert.equal(data('done')[0].awaitingPlan, true);
        assert.deepEqual(data('draft'), []);
        const saved = await apps.getStudioApp(app.id);
        assert.equal(saved.definitionVersion, app.definitionVersion);
        assert.deepEqual(saved.definition, app.definition);
        const session = await apps.getBuilderSession(app.id, OWNER.id);
        assert.deepEqual(session.pendingPlan, data('plan')[0]);
        const refused = session.messages.at(-1).toolCalls.filter(step => !step.ok);
        assert.deepEqual(refused.map(step => step.name), ['app_set_shell', 'app_set_shell']);
        assert.ok(refused.every(step => step.error));

        await expectSaved(saved, { workMode, plan: { ...session.pendingPlan, action: 'approve' } });
        assert.equal((await apps.getBuilderSession(app.id, OWNER.id)).pendingPlan, undefined);
    });
}

test('a plan card also stops a later edit in the same Build round', async () => {
    const app = await createApp('Optional plan');
    const data = await stream({ appId: app.id, workMode: 'build', message: request }, proposeAndEdit);
    assert.deepEqual(data('tool_call').map(e => e.ok), [true, false]);
    assert.equal(data('done')[0].awaitingPlan, true);
    assert.deepEqual(data('draft'), []);
    assert.equal((await apps.getStudioApp(app.id)).definitionVersion, app.definitionVersion);
});

test('Discuss keeps an approved plan read-only and still returns the chat reply', async () => {
    const app = await createApp('Advice');
    const planned = await stream({ appId: app.id, workMode: 'plan', message: request }, call('plan', 'app_propose_plan', proposal));
    const plan = { ...planned('plan')[0], action: 'approve' };
    const reply = 'A narrower menu would leave more room for the page.';
    const data = await stream({ appId: app.id, workMode: 'discuss', plan },
        call('menu', 'app_set_shell', { style: 'rail' }),
        call('read', 'app_get_draft', {}), say(reply));
    assert.deepEqual(data('tool_call').map(e => e.ok), [false, true]);
    assert.equal(data('done')[0].finalized, false);
    assert.deepEqual(data('draft'), []);
    assert.ok(data('message').some(e => e.content === reply));
    assert.equal((await apps.getStudioApp(app.id)).definitionVersion, app.definitionVersion);
});

test('Data planning can offer a change for confirmation without saving or continuing after the card', async () => {
    const app = await createApp('Tables');
    const table = { key: 'orders', fields: [{ key: 'title', type: 'text' }] };
    const data = await stream({ appId: app.id, workMode: 'plan', message: 'Plan an orders table.', context: { dataView: 'tables' } }, onEvent => {
        onEvent('tool_use', { id: 'read', name: 'app_get_data_model', input: {} });
        onEvent('tool_use', { id: 'direct', name: 'app_upsert_table', input: table });
        onEvent('tool_use', { id: 'propose', name: 'app_upsert_table', input: { ...table, access: { default: 'none', roles: { public: { create: true } } } } });
        call('late', 'app_get_data_model', {})(onEvent);
    });
    assert.deepEqual(data('tool_call').map(e => e.ok), [true, false, false, false]);
    assert.equal(data('review_questions').length, 1);
    assert.deepEqual(data('draft'), []);
    assert.deepEqual(data('data_model'), []);
    const session = await apps.getBuilderSession(app.id, OWNER.id);
    assert.equal(session.heldChange.name, 'app_upsert_table');
    assert.equal(session.approvedPlan, undefined);
    assert.equal((await apps.getStudioApp(app.id)).definitionVersion, app.definitionVersion);
});

test('Build saves directly without waiting for a plan', async () => {
    await expectSaved(await apps.getStudioApp(buildId), { workMode: 'build', message: request });
});
