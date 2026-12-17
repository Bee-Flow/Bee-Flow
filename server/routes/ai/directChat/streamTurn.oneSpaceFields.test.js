/** The browser and the tool caller are fixtures. No provider or Nextcloud service runs here. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    seen, callTool, livePage, liveQuestion, report, liveTurn, frameId, bindingFor,
} = require('../../../testUtils/directChatStream.testkit');

const title = { id: 'field_42_8', kind: 'fill', label: 'Title' };
const details = { id: 'field_42_9', kind: 'fill', label: 'Description' };
const choice = { id: 'field_42_10', kind: 'activate', label: 'Choose high priority' };
const save = { id: 'c1', kind: 'activate', label: 'Save' };
const name = { controlId: title.id, value: 'Handle feedback' };
const describe = { controlId: details.id, value: 'Review feedback' };
const page = { ...livePage, app: 'planner', label: 'Planner', approval: 'all', controls: [title, details, choice] };
const question = { ...liveQuestion, message: 'Create a card for handling feedback and add the details.', oneSpacePage: page };

test('form fields use fresh screens before a separate save, without replaying field values', async () => {
    callTool('onespace_action', { ...name, nextFields: [
        { ...describe, value: 'Review\nfeedback' }, { controlId: choice.id, askApproval: true },
    ] });
    callTool('onespace_action', { controlId: save.id });
    const steps = [];
    const screens = [[save, choice, details], [save, choice], [save], []];
    await liveTurn(question, async card => {
        steps.push([card.pageId, card.controlId, card.value, card.requiresApproval]);
        assert.equal((await report(card, { oneSpacePage: { ...page, pageId: 'draft' + steps.length, controls: screens.shift() } })).status, 200);
    });
    assert.deepEqual(steps, [[page.pageId, title.id, name.value, false], ['draft1', details.id, describe.value, false],
        ['draft2', choice.id, undefined, true], ['draft3', save.id, undefined, false]]);
    const outputs = seen.streams.at(-1).messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
    assert.equal(outputs[0].completedFields, 3);
    assert.deepEqual(outputs[0].latestScreen.controls, [save]);
    assert.doesNotMatch(JSON.stringify(outputs), /Handle feedback|Review feedback/);
});

test('each field honours Ask, and denial, changed scope and changed meaning stop the sequence', async () => {
    for (const variant of ['denied', 'replacement', 'label', 'kind', 'always']) {
        const first = { ...page, app: 'gallery', label: 'Gallery', approval: 'always' };
        callTool('onespace_action', { ...name, nextFields: [describe, { controlId: choice.id }] });
        let count = 0;
        await liveTurn({ ...question, oneSpacePage: first }, async card => {
            assert.equal(card.requiresApproval, true);
            count++;
            if (variant === 'denied' && count === 2) {
                assert.equal((await report(card, { status: 'denied' })).status, 200);
                return;
            }
            const altered = { replacement: { id: 'field_87_9' }, label: { label: 'Different field' }, kind: { kind: 'activate' } };
            const next = { ...first, pageId: 'step' + count, controls: [save, { ...details, ...altered[variant] }, choice] };
            assert.equal((await report(card, { oneSpacePage: next })).status, 200);
        });
        assert.equal(count, variant === 'always' ? 3 : variant === 'denied' ? 2 : 1, variant);
    }
});

test('preflight rejects hidden, cross-form, submit, invalid and oversized plans before any mutation', async () => {
    for (const extra of [
        { controlId: 'field_42_404', value: 'Missing' }, { controlId: 'field_77_8', value: 'Other form' },
        { controlId: 'c1' }, { controlId: 'nav_calendar' }, { ...describe, value: 'https://example.invalid' },
        { ...describe, value: 'x'.repeat(501) }, { ...describe, script: 'no' }, { ...describe, value: undefined },
        { controlId: choice.id, value: 'yes' }, { ...describe, askApproval: 'false' }, name,
    ]) {
        callTool('onespace_action', { ...name, nextFields: [extra] });
        const controls = [...page.controls, save, { ...title, id: 'field_77_8' }];
        await liveTurn({ ...question, oneSpacePage: { ...page, controls } }, () => assert.fail('Unexpected field change'));
    }
});

test('large plans are rejected whole, and only live forms advertise grouping', async () => {
    const { pageDefinitions } = require('../../../usecases/ai/directChat/oneSpaceCatalog.mts');
    const actions = (available, flow) => pageDefinitions(available, flow).find(t => t.function.name === 'onespace_action');
    assert.equal(actions(false, true), undefined);
    assert.equal(actions(true, false).function.parameters.properties.nextFields, undefined);
    const schema = actions(true, true).function.parameters.properties.nextFields;
    assert.equal(schema.maxItems, 11);
    const extra = Array.from({ length: 12 }, (_, i) => ({ ...describe, value: 'Step ' + i }));
    for (const nextFields of [[], extra]) {
        callTool('onespace_action', { ...name, nextFields });
        await liveTurn(question, () => assert.fail('Unexpected first field'));
    }
});

test('plan-wide review cannot be weakened by an individual step, even with full access', async () => {
    callTool('onespace_action', { ...name, askApproval: true, nextFields: [{ ...describe, askApproval: false }] });
    const steps = [];
    await liveTurn(question, async card => {
        steps.push(card.requiresApproval);
        const next = { ...page, pageId: 'approved' + steps.length, controls: [details, save] };
        assert.equal((await report(card, { oneSpacePage: next })).status, 200);
    });
    assert.deepEqual(steps, [true, true]);
});

test('the question reserves all field slots before starting a plan', async t => {
    const { enablePageTools, pageRunner } = require('../../../usecases/ai/directChat/oneSpaceTools.mts');
    const { LIVE_TOOL_LIMIT } = require('../../../usecases/ai/directChat/oneSpaceFlow.mts');
    t.mock.method(require('../../../stores/agent/conversationAccess'), 'resolveConversationAccess', async () => ({
        isOwner: true, canPost: true, sharedScope: 'private',
    }));
    const req = { connectorAuth: { orgId: 'org1', ncUid: 'demo' }, session: { user: { id: 'u1' } } };
    const turn = { req, userId: 'u1', convId: 'fields', directChatTools: [], clientAbort: new AbortController() };
    await enablePageTools(turn, { ...page, sessionId: frameId }, JSON.stringify(page), async text => text);
    const run = pageRunner(req);
    const sent = [];
    const ctx = {
        req, userId: turn.userId, convId: turn.convId, getOfferedToolNames: () => new Set(['onespace_find', 'onespace_action']),
        send: (event) => { sent.push(event); turn.clientAbort.abort(); },
    };
    for (let i = 1; i < LIVE_TOOL_LIMIT; i++) {
        const lookup = await run({ id: String(i), function: { name: 'onespace_find', arguments: '{}' } }, ctx);
        assert.ok(JSON.parse(lookup.content).controls.length);
    }
    const args = { ...name, nextFields: [describe] };
    const reply = await run({ id: 'last', function: { name: 'onespace_action', arguments: JSON.stringify(args) } }, ctx);
    assert.deepEqual(sent, []);
    assert.equal(JSON.parse(reply.content).stopped, true);
    turn.clientAbort.abort();
});

test('simultaneous field tool calls wait for each receipt. Never queue a generic click', async t => {
    const { enablePageTools, pageRunner } = require('../../../usecases/ai/directChat/oneSpaceTools.mts');
    const { receiveOneSpaceResult } = require('../../../usecases/ai/directChat/oneSpaceDecisions.mts');
    t.mock.method(require('../../../stores/agent/conversationAccess'), 'resolveConversationAccess', async () => ({
        isOwner: true, canPost: true, sharedScope: 'private',
    }));
    for (const outcome of ['applied', 'denied', 'stop', 'private']) {
        const req = { connectorAuth: { orgId: 'org1', ncUid: 'demo' }, session: { user: { id: 'u1' } } };
        const turn = { req, userId: 'u1', convId: 'fields', directChatTools: [], clientAbort: new AbortController() };
        const first = { ...page, controls: [...page.controls, save] };
        await enablePageTools(turn, { ...first, sessionId: frameId }, JSON.stringify(first),
            async text => outcome === 'private' && text === describe.value ? null : text);
        const run = pageRunner(req);
        const cards = [];
        let waiting = false;
        const ctx = {
            req, userId: turn.userId, convId: turn.convId, getOfferedToolNames: () => new Set(['onespace_action']),
            send: (_name, card) => {
                assert.ok(!waiting);
                waiting = true;
                cards.push([card.controlId, card.pageId]);
                setImmediate(async () => {
                    waiting = false;
                    const next = { ...page, controls: [save, details, choice], pageId: 'next' + cards.length };
                    if (outcome === 'stop') return turn.clientAbort.abort();
                    const result = outcome === 'denied' ? { status: 'denied' } : { status: 'applied', oneSpacePage: next };
                    assert.ok(await receiveOneSpaceResult(req, { ...bindingFor(card), ...result }));
                });
            },
        };
        const calls = [name, describe, { controlId: choice.id }, { controlId: save.id }];
        const replies = await Promise.all(calls.map((args, index) => run({
            id: 'field' + index, function: { name: 'onespace_action', arguments: JSON.stringify(args) },
        }, ctx)));
        assert.deepEqual(cards, [[title.id, page.pageId], [details.id, 'next1'], [choice.id, 'next2']].slice(0, outcome === 'applied' ? 3 : 1));
        assert.match(replies[3].content, /Wait|Stop/);
        turn.clientAbort.abort();
    }
});
