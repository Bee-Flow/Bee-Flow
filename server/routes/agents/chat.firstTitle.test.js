'use strict';

/**
 * A chat with an agent is named after the turn (POST /agents/:id/chat/stream):
 * by the title model when it has a title, and otherwise after the person's own
 * first message, so the conversation is never left as "New Chat". The rules
 * are usecases/agents/agentChatTitle.mts (its own test next to it); this pins
 * that the route applies them, stores the title through the agent store and
 * tells the client on the event it already reads (`title_generated`).
 *
 * Run: cd server && node --test routes/agents/chat.firstTitle.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const { installChatKit } = require('./chat.testkit');

const FIRST = 'Maak een korte samenvatting van onze verhuisplanning.';
const EXCHANGE = [{ role: 'user', content: FIRST }, { role: 'assistant', content: 'Hier is de samenvatting.' }];

const fx = {
    userId: 'me',
    agent: null,
    canModify: true,
    modifyThrows: false,
    groups: {},
    ownGroups: [],
    metadata: [],
    conversation: null,
    generatedTitle: undefined,
    titleWrites: [],
};

const { dispatch } = installChatKit(fx, { prefix: 'agent-chat-first-title' });

test.beforeEach(() => {
    Object.assign(fx, {
        agent: { id: 'a1', owner_id: 'me', organization_id: 'org1', is_published: true, shared_groups: [] },
        metadata: [], conversation: null, generatedTitle: undefined, titleWrites: [],
    });
});

const titleEvents = (res) => res.events.filter((e) => e.event === 'title_generated').map((e) => e.data);

test('without a model title a new agent chat is named after its first message', async () => {
    fx.conversation = { id: 'c1', title: 'New Chat', messages: EXCHANGE };
    fx.generatedTitle = 'New Chat'; // what the titler answers when its model call failed
    const res = await dispatch({ message: FIRST });
    assert.deepStrictEqual(fx.titleWrites, [['c1', FIRST]]);
    assert.deepStrictEqual(titleEvents(res), [{ title: FIRST, conversationId: 'c1' }]);
    assert.ok(res.events.some((e) => e.event === 'done'), 'the turn still ends with done');
});

test('a model title is used when there is one', async () => {
    fx.conversation = { id: 'c1', title: 'New Chat', messages: EXCHANGE };
    fx.generatedTitle = 'Samenvatting verhuisplanning';
    const res = await dispatch({ message: FIRST });
    assert.deepStrictEqual(fx.titleWrites, [['c1', 'Samenvatting verhuisplanning']]);
    assert.deepStrictEqual(titleEvents(res), [{ title: 'Samenvatting verhuisplanning', conversationId: 'c1' }]);
});

test('the answer ends with done before the title model is asked, and the title follows on the same stream', async () => {
    fx.conversation = { id: 'c1', title: 'New Chat', messages: EXCHANGE };
    fx.generatedTitle = 'Samenvatting verhuisplanning';
    const res = await dispatch({ message: FIRST });
    const order = res.events.map((e) => e.event).filter((e) => e === 'done' || e === 'title_generated');
    assert.deepStrictEqual(order, ['done', 'title_generated'], 'the composer stops looking busy at the last token, not after a model call');
});

test('a chat that has a title keeps it', async () => {
    fx.conversation = { id: 'c1', title: 'Verhuizing 2027', messages: EXCHANGE };
    fx.generatedTitle = 'New Chat';
    const res = await dispatch({ message: 'En de kosten?' });
    assert.deepStrictEqual(fx.titleWrites, []);
    assert.deepStrictEqual(titleEvents(res), []);
});

test('an ephemeral turn is never named', async () => {
    fx.conversation = { id: 'c1', title: 'New Chat', messages: EXCHANGE };
    const res = await dispatch({ message: FIRST, ephemeral: true });
    assert.deepStrictEqual(fx.titleWrites, []);
    assert.deepStrictEqual(titleEvents(res), []);
});
