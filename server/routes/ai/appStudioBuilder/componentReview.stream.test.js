'use strict';

// One builder request, from the blank Home through a compiled TSX screen, action and saved check.
// The provider and component browser are local doubles. The tools, gates and app store are real.
process.env.STUDIO_APP_CODE_COMPONENTS_ENABLED = '1';
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { scriptBuilderModel, eventsOf } = require('../../../testUtils/builderStreamModel');
const { useBuilderOrg, OWNER } = require('../../../testUtils/studioAppBuilders');
const org = useBuilderOrg();
const { script, seen, call, say } = scriptBuilderModel();
const { _setComponentRenderer } = require('../../../appStudio/appTests/kinds/component.mts');

let api, appId, definition;
before(async () => {
    definition = require('../../../appStudio/componentSpecs').emptyDefinition('Work list');
    appId = await org.setup({ definition });
    const mount = express.Router();
    mount.use('/builder', require('../appStudioBuilder'));
    mount.use(require('../../studioAppData'), require('../../studioAppsRun'));
    api = org.serve(mount);
}, { timeout: 60_000 });
afterEach(() => {
    script.length = seen.length = 0;
    _setComponentRenderer();
});
after(() => org.close());

function result(id) {
    const messages = JSON.parse(seen.at(-1).text);
    const reply = messages.find(m => m.tool_call_id === id);
    assert.ok(reply, 'missing result of ' + id);
    return JSON.parse(reply.content.split('\n').filter(l => !l.startsWith('<app-data') && !l.startsWith('</app-data>')).join('\n'));
}

test('the builder can recover a missing action on a new custom screen in the same request', async () => {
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

const STOCK = `import { useState } from "react";
export default function Stock({ rows, emit }: StockProps) {
    const [note, show] = useState("");
    return <main>
        {rows?.map(r => <button key={r.id} onClick={() => void emit("receive", { id: r.id, count: (r.units ?? 0) + 1 })}>
            {r.item} · {r.units}
        </button>)}
        <button onClick={async () => {
            const answer = await emit("suggest", { counts: rows?.map(r => r.units ?? 0) ?? [] });
            if (answer.ok && typeof answer.result === "string") show(answer.result);
        }}>Suggest</button>
        <output>{note}</output>
    </main>;
}`;

// Exercise the same tool sequence as a single request to build a data-backed screen.
// Only the builder adapter is scripted. The generated app never calls a model.
test('a new stock desk works locally while a repaired suggestion still awaits confirmation', async () => {
    const store = require('../../../stores/studioAppStore');
    const empty = require('../../../appStudio/componentSpecs').emptyDefinition('Stock');
    const app = await store.createStudioApp({ userId: OWNER.id, organizationId: OWNER.organizationId, name: 'Stock', definition: empty });
    let tableId, suggestId, receiveId, nodeId;
    const prompt = { kind: 'ai_generate', prompt: 'Summarize the unit counts.', resultVar: 'answer', output: 'text',
        promptContext: { kind: 'formula', expr: 'value.counts' } };
    const connect = id => call(id, 'app_update_component', { id: nodeId, props: { events: { receive: receiveId, suggest: suggestId } } });
    script.push(
        call('items', 'app_upsert_table', { name: 'Items', fields: [{ key: 'item', type: 'text' }, { key: 'units', type: 'number' }] }),
        send => {
            tableId = result('items').tableId;
            call('seed', 'app_seed_records', { tableId, records: [{ item: 'Folders', units: 7 }] })(send);
        },
        send => call('stock', 'app_code_component', {
            name: 'Stock', props: { rows: { type: 'binding', shape: { table: tableId } } },
            events: { receive: { label: 'Receive' }, suggest: { label: 'Suggest', returns: true } }, source: STOCK,
        })(send),
        send => call('place', 'app_code_screen', {
            name: 'Inventory', screenId: empty.homeScreenId, component: 'Stock', values: { rows: { kind: 'records', tableId } },
        })(send),
        send => {
            nodeId = result('place').nodeId;
            call('receive', 'app_set_action', { action: { kind: 'sequence', steps: [
                { kind: 'update_record', tableId, recordId: { kind: 'formula', expr: 'value.id' },
                    values: { units: { kind: 'formula', expr: 'value.count' } } },
                { kind: 'refresh', tableId },
            ] } })(send);
        },
        send => {
            receiveId = result('receive').actionId;
            call('suggest', 'app_set_action', { action: prompt })(send);
        },
        send => {
            suggestId = result('suggest').actionId;
            connect('incomplete')(send);
        },
        send => call('repair', 'app_set_action', { actionId: suggestId, action: { kind: 'sequence', resultShape: { type: 'string' },
            steps: [prompt, { kind: 'return', value: { kind: 'formula', expr: 'vars.answer.text' } }] } })(send),
        send => connect('ready')(send),
    );
    const res = await api.call('POST', '/api/studio-apps/builder/stream', {
        user: OWNER, body: { appId: app.id, message: 'Build a custom inventory app with sample data, receiving and AI advice.' },
    });
    const events = eventsOf(res.text);
    assert.equal(res.status, 200);
    assert.deepEqual(events.filter(e => e.event === 'error').map(e => e.data.code), []);
    const failed = events.filter(e => e.event === 'tool_call' && !e.data.ok).map(e => e.data.name);
    assert.deepEqual(failed, ['app_update_component']);
    assert.equal(script.length, 0);
    assert.match(events.find(e => e.event === 'tool_call' && !e.data.ok).data.error, /resultShape/);
    const questions = events.filter(e => e.event === 'review_questions').flatMap(e => e.data.questions);
    assert.equal(questions.length, 1);
    assert.match(questions[0].prompt, /suggest/);
    const { definition: saved } = await store.getStudioApp(app.id);
    assert.equal(saved.screens.length, 1);
    const bindings = require('../../../appStudio/codeReachPolicy.mts').codeWirings(saved);
    assert.deepEqual(bindings.map(w => [w.event, w.actionId]), [['receive', receiveId]]);
    assert.equal(saved.actions[receiveId].steps[0].tableId, tableId);
    assert.equal(saved.actions[suggestId].resultShape.type, 'string');
    assert.equal(saved.actions[suggestId].steps.at(-1).kind, 'return');
    await receiveOne(app.id, tableId, receiveId);
    await confirmBinding(app.id, questions[0], receiveId, suggestId);
}, { timeout: 60_000 });

async function confirmBinding(id, card, receive, suggest) {
    const store = require('../../../stores/studioAppStore');
    const session = await store.getBuilderSession(id, OWNER.id);
    assert.equal(session.heldChange.name, 'app_bind_action');
    assert.equal(session.heldChange.args.event, 'suggest');
    script.push(say('The suggestion button is connected.'));
    const next = await api.call('POST', '/api/studio-apps/builder/stream', {
        user: OWNER, body: { appId: id, message: `Q: ${card.prompt}\nA: ${card.options[0]}` },
    });
    assert.equal(next.status, 200);
    assert.equal(eventsOf(next.text).some(e => ['error', 'review_questions'].includes(e.event)), false);
    const { definition: approved } = await store.getStudioApp(id);
    const bindings = require('../../../appStudio/codeReachPolicy.mts').codeWirings(approved);
    assert.deepEqual(Object.fromEntries(bindings.map(w => [w.event, w.actionId])), { receive, suggest });
    assert.ok(!(await store.getBuilderSession(id, OWNER.id)).heldChange);
}

/** Read and change a single sample record through the actual draft routes. */
function recordApi(id, tableId) {
    const root = '/api/studio-apps/' + id;
    const read = async () => {
        const reply = await api.call('GET', root + '/data/tables/' + tableId + '/records', { user: OWNER });
        assert.equal(reply.status, 200);
        assert.equal(reply.body.records.length, 1);
        return reply.body.records[0];
    };
    const update = async (actionId, value) => {
        const updated = await api.call('POST', root + '/actions/' + actionId + '/step?draft=1', {
            user: OWNER, body: { stepIndex: 0, kind: 'update_record', value },
        });
        assert.equal(updated.status, 200);
        return read();
    };
    return { read, update };
}

async function receiveOne(id, tableId, actionId) {
    const { read, update } = recordApi(id, tableId);
    const row = await read();
    assert.equal(row.units, 7);
    const updated = await update(actionId, { id: row.id, count: row.units + 1 });
    assert.equal(updated.units, 8);
}

test('one generated component can serve two screens with distinct data filters and independent actions', async () => {
    const store = require('../../../stores/studioAppStore');
    const empty = require('../../../appStudio/componentSpecs').emptyDefinition('Requests');
    const { id } = await store.createStudioApp({ userId: OWNER.id, organizationId: OWNER.organizationId, name: 'Requests', definition: empty });
    let tableId;
    const lane = (name, label, screenId) => send => call(name, 'app_code_screen', {
        screenId, name, component: 'RequestList', values: {
            label: { kind: 'static', value: label },
            rows: { kind: 'records', tableId, filter: [{ field: 'stage', op: 'eq', value: name }] },
        },
    })(send);
    const change = (key, stage) => send => call(key, 'app_set_action', { action: { kind: 'sequence', steps: [
        { kind: 'update_record', tableId, recordId: { kind: 'formula', expr: 'value.id' }, values: { stage: { kind: 'static', value: stage } } },
        { kind: 'refresh', tableId },
    ] } })(send);
    const bind = (name, action) => send => call('bind' + name, 'app_bind_action', {
        event: 'move', nodeId: result(name).nodeId, actionId: result(action).actionId,
    })(send);
    script.push(
        call('requests', 'app_upsert_table', { name: 'Requests', fields: [{ key: 'subject', type: 'text' }, { key: 'stage', type: 'text' }] }),
        send => {
            tableId = result('requests').tableId;
            call('seed', 'app_seed_records', { tableId, records: [{ subject: 'Print labels', stage: 'Open' }] })(send);
        },
        send => call('list', 'app_code_component', {
            name: 'RequestList', props: { rows: { type: 'binding', shape: { table: tableId } }, label: { type: 'string' } },
            events: { move: { label: 'Move request' } },
            source: `export default function RequestList({ rows, label, emit }: RequestListProps) {
                return <main>{rows?.map(r => <article key={r.id}>{r.subject}
                    <button onClick={() => void emit("move", { id: r.id })}>{label}</button>
                </article>)}</main>
            }`,
        })(send),
        lane('Open', 'Complete', empty.homeScreenId), lane('Done', 'Reopen'),
        call('shell', 'app_set_shell', { style: 'workspace' }),
        change('complete', 'Done'), bind('Open', 'complete'),
        say('Both views are ready.'),
        change('reopen', 'Open'), bind('Done', 'reopen'),
        say('You can complete and reopen requests.'),
    );
    const res = await api.call('POST', '/api/studio-apps/builder/stream', {
        user: OWNER, body: { appId: id, message: 'Build a workspace with open and completed requests. Reuse a custom list to complete or reopen a request.' },
    });
    assert.equal(res.status, 200);
    const events = eventsOf(res.text);
    assert.deepEqual(events.filter(e => e.event === 'error' || (e.event === 'tool_call' && !e.data.ok)).map(e => e.data.name ?? e.data.code), []);
    assert.equal(script.length, 0);
    const { definition: saved } = await store.getStudioApp(id);
    assert.deepEqual(Object.keys(saved.codeComponents), ['RequestList']);
    assert.equal(saved.nav.style, 'workspace');
    assert.equal(saved.homeScreenId, empty.homeScreenId);
    assert.equal(saved.screens.length, 2);
    const [open, done] = saved.screens.map(s => require('../../../appStudio/code/codeScreen.mts').codeScreenNode(s));
    assert.notEqual(open.id, done.id);
    assert.deepEqual([open, done].map(node => node.props.component), ['RequestList', 'RequestList']);
    assert.deepEqual([open, done].map(node => node.props.values.label.value), ['Complete', 'Reopen']);
    assert.notEqual(open.props.events.move, done.props.events.move);
    const checks = seen.map(round => JSON.parse(round.text).at(-1)?.content).filter(text => text?.includes('component events have no action'));
    assert.equal(checks.length, 1);
    assert.ok(checks[0].includes(done.id) && !checks[0].includes(open.id));
    const { read, update } = recordApi(id, tableId);
    const row = await read();
    assert.equal(row.stage, open.props.values.rows.filter[0].value);
    const closed = await update(open.props.events.move, { id: row.id });
    assert.equal(closed.stage, 'Done');
    assert.equal(closed.stage, done.props.values.rows.filter[0].value);
    const reopened = await update(done.props.events.move, { id: row.id });
    assert.equal(reopened.stage, 'Open');
    assert.equal(reopened.subject, row.subject);
}, { timeout: 60_000 });
