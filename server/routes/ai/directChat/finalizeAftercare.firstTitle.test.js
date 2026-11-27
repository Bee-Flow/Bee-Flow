/**
 * A new chat is named after its first message right away, without a model:
 * an answer that fails (the AI service not reachable) no longer leaves a
 * "New Chat" row behind. A model title may still replace that title, and when
 * the title model fails the chat keeps it.
 *
 * Run: cd server && node --test routes/ai/directChat/finalizeAftercare.firstTitle.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { nameNewChat, scheduleTitle } = require('./finalizeAftercare');

function harness() {
    const titles = [];
    const events = [];
    const deps = {
        agentStore: {
            getSystemAgent: async () => null,
            updateDirectConversationTitle: async (convId, title) => { titles.push([convId, title]); },
        },
        configStore: { getConfig: async () => null },
        logUsage: async () => {},
    };
    const send = (event, data) => { events.push([event, data]); };
    return { titles, events, deps, send };
}

test('a chat this turn created is named after its first message and the client is told', async () => {
    const h = harness();
    const title = await nameNewChat({
        convId: 'c1', userId: 'u1', send: h.send,
        tokenizedMessage: 'Maak een korte samenvatting van onze verhuisplanning.',
    }, { createdThisTurn: true }, h.deps);
    assert.strictEqual(title, 'Maak een korte samenvatting van onze verhuisplanning.');
    assert.deepStrictEqual(h.titles, [['c1', title]]);
    assert.deepStrictEqual(h.events, [['title', { title, conversationId: 'c1' }]]);
});

test('the title shows what the person wrote: the Privacy Shield tokens are put back', async () => {
    const h = harness();
    const title = await nameNewChat({
        convId: 'c1', userId: 'u1', send: h.send,
        tokenizedMessage: 'Mail [PERSON_1] about the lease', piiTokenMap: { '[PERSON_1]': 'Jan' },
    }, { createdThisTurn: true }, h.deps);
    assert.strictEqual(title, 'Mail Jan about the lease');
});

test('an existing chat, an incognito chat and a message without words keep their title', async () => {
    const h = harness();
    await nameNewChat({ convId: 'c1', userId: 'u1', send: h.send, tokenizedMessage: 'Hello' }, { createdThisTurn: false }, h.deps);
    await nameNewChat({ convId: null, userId: 'u1', send: h.send, tokenizedMessage: 'Hello', incognito: true }, { createdThisTurn: true }, h.deps);
    await nameNewChat({ convId: 'c1', userId: 'u1', send: h.send, tokenizedMessage: '   ' }, { createdThisTurn: true }, h.deps);
    assert.deepStrictEqual(h.titles, []);
    assert.deepStrictEqual(h.events, []);
});

test('a model title still replaces the title taken from the first message', async () => {
    const h = harness();
    const adapter = { chat: async () => ({ content: 'Moving plan summary' }) };
    const { pendingTitle } = await scheduleTitle({
        conv: { title: 'Summarise our moving plan' }, moderationViolation: false, convId: 'c1', userId: 'u1', send: h.send,
        savedMessages: [{ role: 'user', content: 'Summarise our moving plan' }, { role: 'assistant', content: 'Sure.' }],
        tiers: {}, modelId: 'm', adapter, apiKey: 'k', apiUrl: '',
    }, h.deps);
    await pendingTitle;
    assert.deepStrictEqual(h.titles, [['c1', 'Moving plan summary']]);
});

test('a title the person chose is left alone', async () => {
    const h = harness();
    const adapter = { chat: async () => ({ content: 'Moving plan summary' }) };
    const { pendingTitle } = await scheduleTitle({
        conv: { title: 'My own name' }, moderationViolation: false, convId: 'c1', userId: 'u1', send: h.send,
        savedMessages: [{ role: 'user', content: 'Summarise our moving plan' }, { role: 'assistant', content: 'Sure.' }],
        tiers: {}, modelId: 'm', adapter, apiKey: 'k', apiUrl: '',
    }, h.deps);
    assert.strictEqual(pendingTitle, null);
    assert.deepStrictEqual(h.titles, []);
});

test('when the title model fails the chat is named after its first message, never "New Chat"', async () => {
    const h = harness();
    const adapter = { chat: async () => { throw new Error('API error 401'); } };
    const { pendingTitle } = await scheduleTitle({
        conv: { title: 'New Chat' }, moderationViolation: false, convId: 'c1', userId: 'u1', send: h.send,
        savedMessages: [{ role: 'user', content: 'Summarise our moving plan' }, { role: 'assistant', content: 'Sure.' }],
        tiers: {}, modelId: 'm', adapter, apiKey: 'k', apiUrl: '',
    }, h.deps);
    await pendingTitle;
    assert.ok(h.titles.every(([, title]) => title !== 'New Chat'));
    assert.deepStrictEqual(h.titles.at(-1), ['c1', 'Summarise our moving plan']);
});
