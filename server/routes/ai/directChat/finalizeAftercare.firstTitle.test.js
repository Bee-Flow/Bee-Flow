/**
 * A new chat is named after its first message right away, without a model:
 * an answer that fails (the AI service not reachable) leaves a named row,
 * not "New Chat". A model title may still replace that title, and when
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

test('a title model that answers the chat or tags the language gives way to the first words of the message', async () => {
    for (const answer of ['Goedemorgen. Ik kan de title generator-taak hier alleen uitvoeren, dus ik kan de', 'Wat kan dit (Dutch)']) {
        const h = harness();
        const adapter = { chat: async () => ({ content: answer }) };
        const { pendingTitle } = await scheduleTitle({
            conv: { title: 'New Chat' }, moderationViolation: false, convId: 'c1', userId: 'u1', send: h.send,
            savedMessages: [{ role: 'user', content: 'Wat kan dit?' }, { role: 'assistant', content: 'Goedemorgen! Ik kan je helpen met documenten.' }],
            tiers: {}, modelId: 'm', adapter, apiKey: 'k', apiUrl: '',
        }, h.deps);
        await pendingTitle;
        assert.deepStrictEqual(h.titles.at(-1), ['c1', 'Wat kan dit?'], answer);
    }
});

test('the title call gets the first exchange only, as quoted text', async () => {
    const h = harness();
    const asked = [];
    const adapter = { chat: async (_k, _u, _m, messages) => { asked.push(messages); return { content: 'Verhuisplanning' }; } };
    const { pendingTitle } = await scheduleTitle({
        conv: { title: 'New Chat' }, moderationViolation: false, convId: 'c1', userId: 'u1', send: h.send,
        savedMessages: [
            { role: 'user', content: 'Summarise our moving plan' }, { role: 'assistant', content: 'Sure.' },
            { role: 'user', content: 'Second question' }, { role: 'assistant', content: 'Second answer' },
        ],
        tiers: {}, modelId: 'm', adapter, apiKey: 'k', apiUrl: '',
    }, h.deps);
    await pendingTitle;
    const user = String(asked[0][1].content);
    assert.ok(user.includes('<conversation>\nUser: Summarise our moving plan\nAssistant: Sure.\n</conversation>'), user);
    assert.ok(!user.includes('Second'), user);
});

test('a chat opened on a file is called after the file until a model title replaces it', async () => {
    const h = harness();
    const adapter = { chat: async () => ({ content: 'Brief netter opmaken' }) };
    const { pendingTitle } = await scheduleTitle({
        conv: { title: 'Brief-netjes.docx' }, moderationViolation: false, convId: 'c1', userId: 'u1', send: h.send,
        savedMessages: [
            { role: 'assistant', content: 'The file "Brief-netjes.docx" (version 4) from Documents is part of this conversation.', fileOpen: { documentId: 'd1', name: 'Brief-netjes.docx', version: 4, canEdit: true } },
            { role: 'user', content: 'Maak de brief netter' }, { role: 'assistant', content: 'Klaar.' },
        ],
        tiers: {}, modelId: 'm', adapter, apiKey: 'k', apiUrl: '',
    }, h.deps);
    await pendingTitle;
    assert.deepStrictEqual(h.titles, [['c1', 'Brief netter opmaken']]);
});
