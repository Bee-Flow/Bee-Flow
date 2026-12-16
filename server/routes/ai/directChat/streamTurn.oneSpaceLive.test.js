/** Live controls, native decisions, navigation and calendar receipts. */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
    seen, scriptedCalls, extraTools, pg, settled, fromConnector, frameId,
    pageTools, decision, callTool, readEvent, screenBody, fakeDav, newTask, newEvent,
    confirm, livePage, liveQuestion, bindingFor, report, liveTurn,
} = require('../../../testUtils/directChatStream.testkit');

const dialog = {
    ...livePage, pageId: 'dialog', controls: [{ id: 'name', kind: 'fill', label: 'Team name' }],
    sections: [{ label: 'Dialog', items: ['SYNTHETIC-ENTER-NAME'] }],
};
const ready = {
    ...dialog, pageId: 'dialogReady', controls: [{ id: 'create', kind: 'activate', label: 'Create team · Horizon' }],
    sections: [{ label: 'Dialog', items: ['SYNTHETIC-NAME-ENTERED'] }],
};
const created = {
    ...livePage, pageId: 'after', controls: [], sections: [{ label: 'Teams', items: ['SYNTHETIC-HORIZON-CREATED'] }],
};
test('live flow completes the Teams dialog through three fresh screens in one ordinary private question', async () => {
    callTool('onespace_action', { controlId: 'openForm' });
    callTool('onespace_action', { controlId: 'name', value: 'Horizon' });
    callTool('onespace_action', { controlId: 'create', askApproval: true });
    const expected = [dialog, ready, created];
    const actions = [];
    const events = await liveTurn(liveQuestion, async (card, event) => {
        assert.strictEqual(event, 'onespace_action');
        assert.strictEqual(card.requiresApproval, card.controlId === 'create');
        actions.push([card.pageId, card.controlId, card.value]);
        const page = expected.shift();
        assert.ok(page);
        const receipt = await report(card, { oneSpacePage: page });
        assert.strictEqual(receipt.status, 200);
        assert.deepStrictEqual(receipt.body, { status: 'accepted' });
        assert.strictEqual((await report(card, { oneSpacePage: page })).status, 409);
    });
    assert.deepStrictEqual(actions, [['teams-list', 'openForm', undefined], ['dialog', 'name', 'Horizon'], ['dialogReady', 'create', undefined]]);
    assert.strictEqual(seen.integrationLoads, 0);
    const output = seen.streams.at(-1).messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
    assert.deepStrictEqual(output.map(o => o.latestScreen.controls[0]?.id), ['name', 'create', undefined]);
    assert.match(JSON.stringify(output.at(-1)), /SYNTHETIC-HORIZON-CREATED/);
    assert.doesNotMatch(JSON.stringify(output), /dialogReady|c0ffee00/);
    const conv = events.find(e => e.event === 'conversation_created').data.conversationId;
    const { rows } = await pg.query('SELECT * FROM conversation_messages WHERE conversation_id = $1', [conv]);
    assert.strictEqual(rows.filter(row => row.role === 'user').length, 1);
    assert.doesNotMatch(JSON.stringify(rows), /SYNTHETIC-|openForm|dialogReady|onespace_action/);
});

test('live flow rejects downgraded permissions and binds results to connector, frame and current view', async () => {
    for (const fields of [{ flow: false }, { flow: undefined, approval: 'remember' }, { flow: undefined, approval: 'all' }]) {
        const body = { ...liveQuestion, oneSpacePage: { ...livePage, ...fields } };
        assert.strictEqual((await fromConnector(body)).status, 400);
    }
    callTool('onespace_action', { controlId: 'openForm' });
    callTool('onespace_action', { controlId: 'name', value: 'Horizon' });
    let count = 0;
    await liveTurn(liveQuestion, async card => {
        count++;
        for (const headers of [{ 'x-test-connector': 'no' }, { 'x-test-nc-user': 'other' }]) {
            assert.strictEqual((await report(card, { oneSpacePage: dialog }, headers)).status, 409);
        }
        assert.strictEqual((await report(card, { oneSpaceSessionId: 'd'.repeat(32) })).status, 409);
        assert.strictEqual((await report(card, { oneSpacePage: { ...dialog, approval: 'all' } })).status, 409);
        assert.strictEqual((await report(card, { oneSpacePage: dialog })).status, 409);
    });
    assert.strictEqual(count, 1);
    assert.doesNotMatch(JSON.stringify(seen.streams), /SYNTHETIC-ENTER-NAME/);
});

test('live flow ends on denial, stale screen, busy host, failure, navigation, or an incompatible fresh page', async () => {
    const cases = [
        { status: 'denied' }, { status: 'stale' }, { status: 'busy' }, { status: 'failed' }, { status: 'applied' },
        { oneSpacePage: { ...dialog, screenOnly: undefined } }, { oneSpacePage: { ...dialog, app: 'files' } },
        { oneSpacePage: { ...dialog, flow: undefined, approval: 'always' } },
    ];
    for (const fields of cases) {
        scriptedCalls.length = 0;
        callTool('onespace_action', { controlId: 'openForm' });
        callTool('onespace_action', { controlId: 'name', value: 'Horizon' });
        let count = 0;
        await liveTurn(liveQuestion, async card => {
            count++;
            assert.strictEqual((await report(card, fields)).status, fields.oneSpacePage ? 409 : 200);
        });
        assert.strictEqual(count, 1);
    }
    assert.doesNotMatch(JSON.stringify(seen.streams), /SYNTHETIC-ENTER-NAME/);
});

test('live flow cannot repeat a successful mutation after the control id changes', async () => {
    callTool('onespace_action', { controlId: 'create' });
    callTool('onespace_action', { controlId: 'fresh' });
    let count = 0;
    const body = { ...liveQuestion, oneSpacePage: { ...ready, approval: 'all' } };
    await liveTurn(body, async card => {
        count++;
        assert.strictEqual(card.requiresApproval, false);
        const page = { ...body.oneSpacePage, controls: [{ ...ready.controls[0], id: 'fresh' }] };
        assert.strictEqual((await report(card, { oneSpacePage: page })).status, 200);
    });
    assert.strictEqual(count, 1);
    assert.match(JSON.stringify(seen.streams), /already applied/);
});

test('live flow waits for separate native decisions and never treats all as a server override', async t => {
    const state = fakeDav(t);
    const body = { ...pageTools, oneSpacePage: { ...pageTools.oneSpacePage, flow: true, approval: 'all' } };
    callTool('nextcloud_tasks_create', { ...newTask, askApproval: true });
    callTool('nextcloud_create_folder', { path: '/Work/Team files', askApproval: false });
    callTool('nextcloud_create_folder', { path: '/Work/Team files' });
    const proposals = [];
    await liveTurn(body, async (card, event) => {
        assert.strictEqual(event, 'onespace_confirm');
        assert.strictEqual(state.writes.length, proposals.length);
        assert.strictEqual(card.askApproval, card.name === 'nextcloud_tasks_create' ? true : undefined);
        assert.doesNotMatch(JSON.stringify(card.summary), /askApproval/);
        proposals.push(card.name);
        assert.strictEqual((await report(card, {})).status, 409);
        assert.strictEqual((await confirm(card)).body.status, 'completed');
        assert.strictEqual((await confirm(card)).status, 409);
    });
    assert.deepStrictEqual(proposals, ['nextcloud_tasks_create', 'nextcloud_create_folder']);
    assert.deepStrictEqual(state.writes.map(row => row.method), ['PUT', 'MKCOL']);
    assert.match(JSON.stringify(seen.streams), /already completed/);
});

test('live flow native denial ends the question and blocks all later changes', async t => {
    const state = fakeDav(t);
    const body = { ...pageTools, oneSpacePage: { ...pageTools.oneSpacePage, flow: true, approval: 'remember' } };
    callTool('nextcloud_tasks_create', newTask);
    callTool('nextcloud_create_folder', { path: '/Work/Team files' });
    let count = 0;
    await liveTurn(body, async card => {
        count++;
        assert.strictEqual((await decision({ ...bindingFor(card), approved: false })).body.status, 'declined');
        assert.strictEqual((await confirm(card)).status, 409);
    });
    assert.strictEqual(count, 1);
    assert.deepStrictEqual(state.writes, []);
});

test('live flow repeats Next or scrolling only after the actual displayed content changes', async () => {
    for (const label of ['Knop gebruiken · Volgende', 'Scroll down · area 2']) {
        const page = { ...livePage, controls: [{ kind: 'activate', id: 'step', label }] };
        for (let i = 0; i < 3; i++) callTool('onespace_action', { controlId: 'step' });
        let count = 0;
        await liveTurn({ ...liveQuestion, oneSpacePage: page }, async card => {
            const next = { ...page, pageId: 'random' + (++count), sections: [{ label: 'Overview', items: ['Other visible rows'] }] };
            assert.strictEqual((await report(card, { oneSpacePage: next })).status, 200);
        });
        assert.strictEqual(count, 2, 'a page id change alone must not permit another activation');
    }
});

test('live flow rejects expired approvals and ignores late receipts after Stop', async t => {
    callTool('onespace_action', { controlId: 'openForm' });
    await liveTurn(liveQuestion, async card => {
        const later = Date.now() + 101000;
        const clock = t.mock.method(Date, 'now', () => later);
        try {
            assert.strictEqual((await report(card, { oneSpacePage: dialog })).status, 409);
        } finally { clock.mock.restore(); }
    });
    const abort = new AbortController();
    const state = fakeDav(t);
    const body = { ...pageTools, oneSpacePage: { ...pageTools.oneSpacePage, flow: true, approval: 'all' } };
    let stopped;
    callTool('nextcloud_tasks_create', newTask);
    await assert.rejects(() => liveTurn(body, card => {
        stopped = card;
        abort.abort();
    }, abort), { name: 'AbortError' });
    await settled();
    assert.ok(stopped);
    assert.strictEqual((await confirm(stopped)).status, 409);
    assert.deepStrictEqual(state.writes, []);
});

test('live flow never releases a second screen blocked by a privacy scan', async t => {
    const { enablePageTools, pageRunner } = require('../../../usecases/ai/directChat/oneSpaceTools.mts');
    const { receiveOneSpaceResult } = require('../../../usecases/ai/directChat/oneSpaceDecisions.mts');
    const req = { connectorAuth: { orgId: 'org1', ncUid: 'demo' }, session: { user: { id: 'u1' } } };
    const turn = { req, userId: 'u1', convId: 'testPrivacy', directChatTools: [] };
    const scan = async text => text.includes('SYNTHETIC-ENTER-NAME') ? null : text;
    await enablePageTools(turn, { ...livePage, sessionId: frameId }, JSON.stringify(livePage), scan);
    t.mock.method(require('../../../stores/agent/conversationAccess'), 'resolveConversationAccess', async () => ({
        isOwner: true, canPost: true, sharedScope: 'private',
    }));
    const run = pageRunner(req);
    let resolveCard;
    const nextCard = new Promise(resolve => { resolveCard = resolve; });
    const context = {
        req, userId: turn.userId, convId: turn.convId, getOfferedToolNames: () => new Set(['onespace_action']),
        send: (_name, card) => resolveCard(card),
    };
    const call = { id: 'ask', function: { name: 'onespace_action', arguments: JSON.stringify({ controlId: 'openForm' }) } };
    const pending = run(call, context);
    const card = await nextCard;
    assert.ok(await receiveOneSpaceResult(req, { ...bindingFor(card), status: 'applied', oneSpacePage: dialog }));
    const result = await pending;
    assert.match(result.content, /unavailable/);
    assert.doesNotMatch(result.content, /SYNTHETIC-ENTER-NAME/);
    assert.match((await run(call, context)).content, /Stopped/);
});

test('live flow follows the same Planner card through its editor, checklist, exact choices, dates, save and verification', async () => {
    const title = 'Publish the report';
    const steps = [
        ['Open card “Publish the report”'],
        ['Description', 'Publish the reviewed PDF and confirm the team can open it.'],
        ['Add one checklist item', 'Review the PDF for missing pages.'],
        ['Add one checklist item', 'Open the published PDF as a team member.'],
        ['Priority · choose Low or High', 'High'],
        ['Label · choose Docs or Events', 'Docs'],
        ['Sprint · choose Sprint 8 or Sprint 9', 'Sprint 9'],
        ['Story points', '3'],
        ['Start · YYYY-MM-DD', '2027-01-11'],
        ['Due · YYYY-MM-DD', '2027-01-12'],
        ['Assignee · choose Alex Lee or Sam Park', 'Sam Park'],
        ['Save card “Publish the report”'],
    ];
    const snapshot = index => {
        const [label, value] = steps[index] || [];
        const controls = label ? [{ id: 'target' + index, kind: value ? 'fill' : 'activate', label }] : [];
        const details = label ? [title, 'Report board'] : [title, 'Report board', 'Saved · Sprint 9 · Sam Park'];
        return { ...livePage, app: 'planner', label: 'Planner', title, pageId: 'view' + index, controls,
            sections: [{ label: 'Card', items: details }] };
    };
    callTool('onespace_find', { query: title });
    for (const [index, [, value]] of steps.entries()) callTool('onespace_action', { controlId: 'target' + index, value });
    callTool('onespace_find', { query: 'Saved' });
    const body = {
        ...liveQuestion, oneSpacePage: snapshot(0),
        message: 'Flesh out Publish the report on Report board with a description and checklist for reviewing and publishing the PDF. '
            + 'High priority, Docs, Sprint 9, 3 points, Jan 11 to Jan 12 2027, Sam Park. Save it.',
    };
    let index = 0;
    await liveTurn(body, async (card, event) => {
        assert.strictEqual(event, 'onespace_action');
        assert.strictEqual(card.pageId, 'view' + index);
        assert.strictEqual(card.controlId, 'target' + index);
        assert.strictEqual(card.requiresApproval, false);
        assert.deepStrictEqual([card.label, card.value], [steps[index][0], steps[index][1]]);
        assert.strictEqual((await report(card, { oneSpacePage: snapshot(++index) })).status, 200);
    });
    assert.strictEqual(index, steps.length);
    assert.strictEqual(seen.integrationLoads, 0);
    const system = seen.streams[0].messages.filter(m => m.role === 'system').map(m => String(m.content)).join(' ');
    assert.match(system, /Never use Tasks or Deck as a substitute/);
    assert.match(system, /locate that same item by title and destination/);
    assert.match(system, /one checklist item at a time/);
    assert.match(system, /YYYY-MM-DD/);
    assert.match(system, /exact visible option label/);
    assert.match(system, /Verify the saved details/);
    const results = seen.streams.at(-1).messages.filter(m => m.role === 'tool');
    assert.match(results.at(-1).content, /Saved · Sprint 9 · Sam Park/);
    assert.strictEqual(results.length, 14);
});

test('live flow task instructions ask about a bare title and leave unspecified commitments alone', async () => {
    const { pageDefinitions } = require('../../../usecases/ai/directChat/oneSpaceCatalog.mts');
    const page = { ...livePage, app: 'tasks', label: 'Tasks' };
    const response = await fromConnector({ ...liveQuestion, message: 'Task title only · Prepare the demo', oneSpacePage: page });
    assert.strictEqual(response.status, 200);
    const system = seen.streams[0].messages.filter(m => m.role === 'system').map(m => String(m.content)).join(' ');
    assert.match(system, /ask one short follow-up/);
    assert.match(system, /Never invent an owner, dates, status, scope, priority, labels, sprint or story points/);
    assert.match(system, /directly implied details/);
    assert.match(system, /concrete description/);
    const action = pageDefinitions(true).find(tool => tool.function.name === 'onespace_action');
    assert.match(action.function.description, /one plain line.*one checklist item.*exact visible option label.*YYYY-MM-DD/);
    seen.streams.length = 0;
    await fromConnector(liveQuestion);
    assert.doesNotMatch(JSON.stringify(seen.streams[0].messages), /one checklist item at a time/);
});

test('live flow Full access can request a fresh decision for one step and never lowers Always', async () => {
    const cases = [
        ['all', undefined, false], ['all', true, true], ['remember', false, false], ['remember', true, true],
        ['always', false, true], ['safe', false, true],
    ];
    for (const [approval, askApproval, mustReview] of cases) {
        callTool('onespace_action', { controlId: 'openForm', askApproval });
        let count = 0;
        await liveTurn({ ...liveQuestion, oneSpacePage: { ...livePage, approval } }, async card => {
            count++;
            assert.strictEqual(card.requiresApproval, mustReview);
            assert.ok(!Object.hasOwn(card, 'askApproval'));
            assert.strictEqual((await report(card, { status: 'denied' })).status, 200);
        });
        assert.strictEqual(count, 1);
    }
    callTool('onespace_action', { controlId: 'openForm', askApproval: 'false' });
    const invalid = await fromConnector(liveQuestion);
    assert.strictEqual(readEvent(invalid, 'onespace_action'), undefined);
    callTool('onespace_action', { controlId: 'go', askApproval: false });
    assert.strictEqual(readEvent(await fromConnector(pageTools), 'onespace_action'), undefined);
});

test('live flow offers askApproval only on the 19 reviewed native writes and the screen action', () => {
    const { nativeCatalog, changeLabels, pageDefinitions, checkedArguments } = require('../../../usecases/ai/directChat/oneSpaceCatalog.mts');
    const offered = [
        ...require('../../../integrations/nextcloudTools').NEXTCLOUD_TOOLS,
        ...require('../../../integrations/nextcloudTalkTools').NEXTCLOUD_TALK_TOOLS,
        ...require('../../../integrations/nextcloudDeckTools').NEXTCLOUD_DECK_TOOLS,
        ...require('../../../integrations/nextcloudNotesTools').NEXTCLOUD_NOTES_TOOLS,
        ...require('../../../integrations/nextcloudMailTools').NEXTCLOUD_MAIL_TOOLS,
        ...require('../../../integrations/nextcloudCalendarTools').NEXTCLOUD_CALENDAR_TOOLS,
        ...require('../../../integrations/nextcloudTasksTools').NEXTCLOUD_TASKS_TOOLS,
    ];
    const hasFlag = tool => tool.function.parameters.properties.askApproval?.type === 'boolean';
    const choices = nativeCatalog(offered, undefined, { flow: true, app: 'files' });
    const writes = [...choices].filter(([, tool]) => hasFlag(tool)).map(([name]) => name);
    assert.strictEqual(writes.length, 19);
    assert.deepStrictEqual(writes.sort(), [...changeLabels.keys()].sort());
    assert.deepStrictEqual(pageDefinitions(true, true).map(hasFlag), [false, true]);
    assert.deepStrictEqual(pageDefinitions(true).map(hasFlag), [false, false]);
    assert.ok([...nativeCatalog(offered).values()].every(tool => !hasFlag(tool)));
    const task = choices.get('nextcloud_tasks_create');
    for (const askApproval of ['true', 1, null, {}, []]) assert.strictEqual(checkedArguments(task, { ...newTask, askApproval }), null);
    const lazy = new Map([['nextcloud', { tools: offered }]]);
    const planner = nativeCatalog([], lazy, { flow: true, app: 'planner' });
    assert.ok([...planner.keys()].every(name => !name.startsWith('nextcloud_deck_')));
});

test('live flow in Planner exposes its comment control and cannot invoke even a loaded Deck tool', async t => {
    const original = extraTools.length;
    extraTools.push(...require('../../../integrations/nextcloudDeckTools').NEXTCLOUD_DECK_TOOLS);
    t.after(() => { extraTools.length = original; });
    const dispatched = t.mock.method(require('../../../core/tools/toolDispatcher'), 'executeTool', async () => ({ success: true }));
    const page = { ...livePage, app: 'planner', screenOnly: undefined, approval: 'all',
        controls: [{ kind: 'fill', id: 'comment', label: 'Comment on card “Review”' }] };
    callTool('nextcloud_deck_create_card', { boardId: 1, stackId: 1, title: 'Review' });
    callTool('onespace_action', { controlId: 'comment', value: 'Draft only' });
    const result = await liveTurn({ ...liveQuestion, oneSpacePage: page, message: 'Draft a comment on Review' }, async (card, event) => {
        assert.strictEqual(event, 'onespace_action');
        assert.strictEqual(card.controlId, 'comment');
        assert.strictEqual((await report(card, { status: 'applied' })).status, 200);
    });
    assert.strictEqual(result.filter(e => e.event === 'onespace_action').length, 1);
    assert.ok(seen.streams.every(stream => stream.tools.every(name => !name.startsWith('nextcloud_deck_'))));
    assert.strictEqual(dispatched.mock.callCount(), 0);
    const system = seen.streams[0].messages.filter(m => m.role === 'system').map(m => String(m.content)).join(' ');
    assert.match(system, /Planner comment is a separate action/);
    assert.match(system, /askApproval true/);
    assert.doesNotMatch(system, /nextcloud_deck_/);
});

// The model and DAV endpoints are synthetic. Stream, receipts, budgets,
// privacy checks, private conversation and action decisions use the real API.
const calendarWords = {
    nl: ['Nieuwe afspraak', 'Agenda', 'Titel', 'Tijdvak', 'Kalendernavigatie openen', 'Formulier voor een nieuwe afspraak openen',
        'Afspraaktitel invullen', 'Tijdvak invullen · YYYY-MM-DD HH:mm - YYYY-MM-DD HH:mm', 'Nieuwe afspraak opslaan', 'Afspraaklocatie invullen', 'Afspraakomschrijving invullen'],
    en: ['New event', 'Calendar', 'Title', 'Time slot', 'Open navigation', 'Open the new event form',
        'Fill in event title', 'Set event times · YYYY-MM-DD HH:mm - YYYY-MM-DD HH:mm', 'Save new event', 'Fill in event location', 'Fill in event description'],
};
const eventTime = day => '2026-12-' + day + ' 10:00 - 2026-12-' + day + ' 11:00';

function calendarView(language, phase, day, summary = 'SYNTHETIC-EVENT') {
    const [section, calendar, title, slot, nav, open, name, time, save, location, description] = calendarWords[language];
    const editing = phase >= 2;
    const label = [nav, open, name, time, save + ' · ' + eventTime(day).slice(0, 16), location, description][phase];
    const items = [calendar + ' · My list'];
    if (phase > 2) items.push(title + ' · ' + summary);
    if (phase > 3) items.push(slot + ' · ' + eventTime(day));
    items.push((language === 'nl' ? 'Tijdzone' : 'Time zone') + ' · Europe/Amsterdam');
    return {
        ...livePage, app: 'calendar', label: calendar, title: editing ? section : calendar,
        pageId: 'view' + day + '_' + phase, controls: [{ kind: [2, 3, 5, 6].includes(phase) ? 'fill' : 'activate', id: 'step' + phase, label }],
        sections: editing ? [{ label: section, items }] : [],
    };
}

const detailedEvent = [0, 1, 2, 3, 5, 6, 4];
function requestEvent(day, summary = 'SYNTHETIC-EVENT', phases = [0, 1, 2, 3, 4]) {
    callTool('onespace_find');
    const values = [undefined, undefined, summary, eventTime(day), undefined, 'Room 4', 'Review the launch plan'];
    for (const phase of phases) callTool('onespace_action', { controlId: 'step' + phase, value: values[phase] });
}

test('live Calendar completes three requested events in one screen-only stream after verified saves', async () => {
    for (const language of ['nl', 'en']) {
        seen.streams.length = 0;
        const question = { ...liveQuestion, message: 'Save three events, 17 to 19 December, 10 to 11 each day.', oneSpacePage: calendarView(language, 0, 17) };
        let page = question.oneSpacePage;
        const ids = new Set();
        for (const day of [17, 18, 19]) requestEvent(day, 'SYNTHETIC-EVENT', detailedEvent);
        const events = await liveTurn(question, async (card, event) => {
            assert.strictEqual(event, 'onespace_action');
            assert.strictEqual(card.pageId, page.pageId);
            assert.strictEqual(card.label, page.controls[0].label);
            assert.ok(!ids.has(card.id));
            ids.add(card.id);
            page = calendarView(language, detailedEvent[ids.size % detailedEvent.length], 17 + Math.floor(ids.size / detailedEvent.length));
            assert.strictEqual((await report(card, { oneSpacePage: page })).status, 200);
            if (card.controlId === 'step4') assert.strictEqual((await report(card, { oneSpacePage: page })).status, 409);
        });
        assert.strictEqual(ids.size, 21);
        assert.strictEqual(seen.integrationLoads, 0);
        const output = seen.streams.at(-1).messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
        assert.strictEqual(output.length, 24);
        assert.strictEqual(output.filter(item => item.eventSaved).length, 3);
        const system = seen.streams[0].messages.filter(m => m.role === 'system').map(m => String(m.content)).join(' ');
        assert.match(system, /YYYY-MM-DD HH:mm - YYYY-MM-DD HH:mm/);
        assert.match(system, /open calendar navigation/);
        assert.match(system, /Wait for eventSaved/);
        assert.match(system, /Respect the displayed time zone/);
        assert.match(JSON.stringify(output), /Europe\/Amsterdam/);
        const conv = events.find(e => e.event === 'conversation_created').data.conversationId;
        const { rows } = await pg.query('SELECT * FROM conversation_messages WHERE conversation_id = $1', [conv]);
        assert.strictEqual(rows.filter(row => row.role === 'user').length, 1);
        assert.doesNotMatch(JSON.stringify(rows), /SYNTHETIC-EVENT|step4|eventSaved|onespace_action/);
    }
});

test('Calendar stops on the same event despite a new form, new ids and case or whitespace changes', async () => {
    requestEvent(17);
    requestEvent(17, 'synthetic-event');
    let count = 0;
    await liveTurn({ ...liveQuestion, oneSpacePage: calendarView('en', 0, 17) }, async card => {
        count++;
        const page = calendarView('en', count % 5, 17, count < 5 ? 'SYNTHETIC-EVENT' : ' synthetic-event ');
        assert.strictEqual((await report(card, { oneSpacePage: { ...page, pageId: 'other' + count } })).status, 200);
    });
    assert.strictEqual(count, 9);
    assert.match(JSON.stringify(seen.streams), /already applied/);
});

test('Calendar generation needs a verified return and never follows an uncertain save or refusal', async () => {
    const ready = calendarView('nl', 4, 17);
    const returned = calendarView('nl', 0, 18);
    for (const outcome of [
        { status: 'denied' }, { status: 'failed' }, { status: 'applied' },
        { oneSpacePage: { ...returned, pageId: ready.pageId } },
        { oneSpacePage: { ...returned, sections: ready.sections } },
        { oneSpacePage: { ...returned, controls: [...ready.controls, ...returned.controls] } },
        { oneSpacePage: { ...returned, controls: [{ id: 'step0', kind: 'activate', label: 'Save' }] } },
    ]) {
        scriptedCalls.length = 0;
        callTool('onespace_action', { controlId: 'step4' });
        callTool('onespace_action', { controlId: 'step0' });
        let count = 0;
        await liveTurn({ ...liveQuestion, oneSpacePage: ready }, async card => {
            count++;
            assert.strictEqual((await report(card, outcome)).status, 200);
        });
        assert.strictEqual(count, 1);
    }
    assert.doesNotMatch(JSON.stringify(seen.streams), /eventSaved\\":true/);
});

test('Calendar rejects ambiguous, missing or mismatched displayed fields before offering Save', async () => {
    const ready = calendarView('en', 4, 17);
    const [section] = ready.sections;
    const [calendar, title, slot] = section.items;
    for (const items of [
        [calendar, slot], [title, slot], [calendar, title], [calendar, title, slot, title],
        [calendar, title, slot, 'Time zone · Mars/Unknown'],
        [calendar, title, slot, 'Time zone · Europe/Amsterdam', 'Time zone · UTC'],
        [calendar, title, slot.replace('10:00', '10:15')], [calendar, title, slot.replace('11:00', '09:00')],
        [calendar, title, slot.replace('2026-12-17 11:00', '2027-02-31 11:00')],
    ]) {
        callTool('onespace_action', { controlId: 'step4' });
        const page = { ...ready, sections: [{ ...section, items }] };
        await liveTurn({ ...liveQuestion, oneSpacePage: page }, () => assert.fail('invalid save'));
    }
    callTool('onespace_action', { controlId: 'step2', value: 'Different title' });
    callTool('onespace_action', { controlId: 'step4' });
    await liveTurn({ ...liveQuestion, oneSpacePage: calendarView('en', 2, 17) }, async card => {
        assert.strictEqual(card.controlId, 'step2');
        assert.strictEqual((await report(card, { oneSpacePage: ready })).status, 200);
    });
});

test('live Calendar separately confirms three native writes and blocks the same event via a different offset', async t => {
    const state = fakeDav(t);
    const page = { ...calendarView('nl', 0, 17), screenOnly: undefined, approval: 'all' };
    callTool('nextcloud_calendar_list');
    for (const day of ['11', '12', '13']) {
        callTool('nextcloud_calendar_create_event', { ...newEvent, start: newEvent.start.replace('-11T', '-' + day + 'T'), end: newEvent.end.replace('-11T', '-' + day + 'T') });
    }
    callTool('nextcloud_calendar_create_event', { ...newEvent, start: '2027-01-11T08:00:00Z', end: '2027-01-11T09:00:00Z', description: 'Different note' });
    let count = 0;
    await liveTurn({ ...liveQuestion, oneSpacePage: page }, async (card, event) => {
        assert.strictEqual(event, 'onespace_confirm');
        assert.strictEqual(card.name, 'nextcloud_calendar_create_event');
        assert.strictEqual(state.writes.length, count++);
        assert.strictEqual((await confirm(card)).body.status, 'completed');
        assert.strictEqual((await confirm(card)).status, 409);
    });
    assert.strictEqual(count, 3);
    assert.strictEqual(state.writes.length, 3);
    for (const row of state.writes) assert.doesNotMatch(row.body, /ATTENDEE/);
    assert.match(JSON.stringify(seen.streams), /already completed/);
});

test('Calendar never repeats a write by switching between the native and screen path', async t => {
    const state = fakeDav(t);
    const page = { ...calendarView('en', 4, 17), screenOnly: undefined };
    const screen = () => callTool('onespace_action', { controlId: 'step4' });
    const native = () => callTool('nextcloud_calendar_create_event', newEvent);
    for (const first of ['onespace_action', 'onespace_confirm']) {
        (first === 'onespace_action' ? [screen, native] : [native, screen]).forEach(queue => queue());
        let count = 0;
        await liveTurn({ ...liveQuestion, oneSpacePage: page }, async (card, event) => {
            count++;
            assert.strictEqual(event, first);
            if (event === 'onespace_confirm') return assert.strictEqual((await confirm(card)).body.status, 'completed');
            const after = { ...calendarView('en', 0, 18), screenOnly: undefined };
            assert.strictEqual((await report(card, { oneSpacePage: after })).status, 200);
        });
        assert.strictEqual(count, 1);
    }
    assert.strictEqual(state.writes.length, 1);
});

test('the 30-round ceiling is exclusive to live OneSpace and closes with no extra action', async () => {
    for (const [body, limit] of [[screenBody, 15], [liveQuestion, 30]]) {
        seen.streams.length = 0;
        for (let i = 0; i < limit; i++) callTool('onespace_find');
        callTool('onespace_action', { controlId: body.oneSpacePage.controls[0].id });
        await liveTurn(body, () => assert.fail('tool budget exceeded'));
        assert.strictEqual(seen.streams.at(-1).messages.filter(m => m.role === 'tool').length, limit);
    }
});

test('Calendar withholds a save if the privacy scan masked its destination or visible draft', () => {
    const { CalendarSequence } = require('../../../usecases/ai/directChat/oneSpaceCalendar.mts');
    const page = calendarView('en', 4, 17);
    const sequence = new CalendarSequence();
    const [save] = page.controls;
    assert.ok(sequence.control(page, page, save));
    for (const original of ['My list', 'SYNTHETIC-EVENT', 'Europe/Amsterdam', '2026-12-17']) {
        const filtered = JSON.parse(JSON.stringify(page).replace(original, 'masked'));
        assert.strictEqual(sequence.control(page, filtered, save), null);
    }
});

test('live app launcher continues a single screen-only request through a verified Calendar save', async () => {
    const initial = { ...livePage, approval: 'all', controls: [{ kind: 'activate', id: 'nav_calendar', label: 'App openen · Agenda' }] };
    callTool('onespace_action', { controlId: 'nav_calendar' });
    requestEvent(17, 'Testafspraak');
    const expected = ['nav_calendar', 'step0', 'step1', 'step2', 'step3', 'step4'];
    const transitions = [0, 1, 2, 3, 4, 0];
    const question = { ...liveQuestion, message: 'Kan je naar mijn agenda gaan en een nieuwe testafspraak maken?', oneSpacePage: initial };
    const events = await liveTurn(question, async card => {
        assert.strictEqual(card.controlId, expected.shift());
        assert.strictEqual(card.requiresApproval, false);
        const view = calendarView('nl', transitions.shift(), 17, 'Testafspraak');
        assert.strictEqual((await report(card, { oneSpacePage: { ...view, pageId: 'calendar-' + expected.length, approval: 'all' } })).status, 200);
    });
    assert.strictEqual(expected.length, 0);
    const messages = seen.streams.at(-1).messages;
    const steps = messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
    assert.match(steps[0].instruction, /Continue the original task/);
    assert.match(steps[0].instruction, /15-minute/);
    assert.match(steps[0].instruction, /no guests/);
    assert.strictEqual(steps.at(-1).eventSaved, true);
    assert.strictEqual(seen.integrationLoads, 0);
    const conv = events.find(e => e.event === 'conversation_created').data.conversationId;
    const { rows } = await pg.query('SELECT * FROM conversation_messages WHERE conversation_id = $1', [conv]);
    assert.strictEqual(rows.filter(row => row.role === 'user').length, 1);
    assert.doesNotMatch(JSON.stringify(rows), /nav_calendar|eventSaved|onespace_action/);
});

test('app changes require a bound launcher, a fresh page and unchanged permission scope', async () => {
    const control = { kind: 'activate', id: 'nav_calendar', label: 'Open app · Calendar' };
    const page = { ...livePage, controls: [control] };
    for (const change of [{ app: 'mail' }, { app: 'circles' }, { pageId: page.pageId }, { approval: 'all' }, { screenOnly: undefined }]) {
        callTool('onespace_action', { controlId: control.id });
        callTool('onespace_action', { controlId: 'step0' });
        let count = 0;
        await liveTurn({ ...liveQuestion, oneSpacePage: page }, async card => {
            count++;
            assert.strictEqual(card.controlId, control.id);
            assert.strictEqual((await report(card, { oneSpacePage: { ...calendarView('en', 0, 17), ...change } })).status, 409);
        });
        assert.strictEqual(count, 1);
    }
    const { expectedApp } = await import('../../../usecases/ai/directChat/oneSpaceNavigation.mts');
    for (const id of ['nav_admin', 'nav_settings', 'nav_app_api_bee_flow_main', 'nav_circles', 'nav_security', 'nav_']) {
        assert.strictEqual(expectedApp(page, { ...control, id }), null);
    }
    assert.strictEqual(expectedApp(page, { ...control, kind: 'fill' }), null);
    assert.strictEqual(expectedApp(page, { ...control, label: 'Open file' }), null);
    assert.strictEqual(expectedApp({ ...page, flow: false }, control), null);
    assert.strictEqual(expectedApp(page, { ...control, id: 'button1' }), page.app);
});
