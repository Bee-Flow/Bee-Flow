'use strict';

// One builder request, from the blank Home through a compiled TSX screen, action and saved check.
// The provider and component browser are local doubles. The tools, gates and app store are real.
process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { scriptBuilderModel, eventsOf } = require('../../../testUtils/builderStreamModel');
const { useBuilderOrg, OWNER } = require('../../../testUtils/studioAppBuilders');
const org = useBuilderOrg();
const { script, seen, call, say } = scriptBuilderModel();
const { _setComponentRenderer } = require('../../../appStudio/appTests/kinds/component.mts');

after(async () => { _setComponentRenderer(); await org.close(); });

function result(id) {
    const messages = JSON.parse(seen.at(-1).text);
    const reply = messages.find(m => m.tool_call_id === id);
    assert.ok(reply, 'missing result of ' + id);
    return JSON.parse(reply.content.split('\n').filter(l => !l.startsWith('<app-data') && !l.startsWith('</app-data>')).join('\n'));
}

test('the builder can recover a missing action on a new custom screen in the same request', async () => {
    const definition = require('../../../appStudio/componentSpecs').emptyDefinition('Work list');
    const appId = await org.setup({ definition });
    const mount = express.Router();
    mount.use('/builder', require('../appStudioBuilder'));
    const api = org.serve(mount);
    let renders = 0;
    _setComponentRenderer(async input => {
        renders++;
        assert.equal(input.component, 'TaskView');
        assert.equal(input.journey[0].click, 'Select task');
        return { ok: true, text: 'Task selected', calls: [{ op: 'emit', name: 'select' }], errors: [] };
    });
    script.push(
        call('create', 'app_code_component', {
            name: 'TaskView', events: { select: { label: 'Select task' } },
            source: 'export default function TaskView({emit}:TaskViewProps){return <button onClick={()=>void emit("select",{})}>Select task</button>}',
        }),
        call('place', 'app_code_screen', { name: 'Tasks', component: 'TaskView', screenId: definition.homeScreenId }),
        call('action', 'app_set_action', { action: { kind: 'sequence', steps: [{ kind: 'toast', message: 'Task selected' }] } }),
        say('The task screen is ready.'),
        onEvent => call('wire', 'app_bind_action', { nodeId: result('place').nodeId, event: 'select', actionId: result('action').actionId })(onEvent),
        call('verify', 'app_upsert_test', {
            kind: 'component', target: { component: 'TaskView' }, name: 'Select a task',
            spec: { values: {}, journey: [{ click: 'Select task' }], expect: [{ path: 'calls', op: 'contains', value: 'emit:select' }] },
        }),
        say('The task can be selected.'),
    );
    const res = await api.call('POST', '/api/studio-apps/builder/stream', {
        user: OWNER, body: { appId, message: 'Build a task screen with a custom selection control.' },
    });
    assert.equal(res.status, 200);
    const events = eventsOf(res.text);
    const steps = events.filter(e => e.event === 'tool_call').map(e => e.data);
    assert.deepEqual(steps.filter(s => !s.ok).map(s => [s.name, s.error]), []);
    assert.deepEqual(events.filter(e => e.event === 'error').map(e => e.data.code), []);
    assert.equal(script.length, 0);
    assert.match(seen[4].text, /component events have no action/);
    const store = require('../../../stores/studioAppStore');
    const app = await store.getStudioApp(appId);
    assert.equal(app.definition.screens.length, 1);
    const [link] = require('../../../appStudio/codeReachPolicy.mts').codeWirings(app.definition);
    assert.equal(link.event, 'select');
    assert.equal(app.definition.codeComponents.TaskView.events.select.label, 'Select task');
    assert.equal(app.definition.actions[link.actionId].steps[0].kind, 'toast');
    assert.equal(renders, 1);
    const event = events.find(e => e.event === 'test_report');
    assert.equal(event.data.scope, 'component');
    assert.equal(event.data.verdict, 'passed');
    const saved = await store.getBuilderSession(appId, OWNER.id);
    assert.equal(saved.messages.at(-1).testOutcome.verdict, 'passed');
    assert.equal(saved.messages.at(-1).testOutcome.changed, false);
}, { timeout: 60_000 });
