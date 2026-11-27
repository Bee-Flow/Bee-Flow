/**
 * The title of an agent conversation after a turn (./agentChatTitle.mts): a
 * model title when one can be made, and otherwise the person's own first
 * message, so a chat with an agent is never left as "New Chat".
 *
 * Run: cd server && node --test usecases/agents/agentChatTitle.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const { titleAgentConversation } = require('./agentChatTitle.mts');

const FIRST = 'Maak een korte samenvatting van onze verhuisplanning.';
const EXCHANGE = [{ role: 'user', content: FIRST }, { role: 'assistant', content: 'Hier is de samenvatting.' }];

/** @param {{ generated?: unknown, generate?: () => Promise<unknown>, shield?: (id: string, text: string) => Promise<{ text: string, restore: (t: string) => string }>, writeFails?: boolean }} [over] */
function harness(over = {}) {
    /** @type {Array<[string, string]>} */
    const writes = [];
    /** @type {string[]} */
    const sentToModel = [];
    const deps = {
        updateConversationTitle: async (/** @type {string} */ id, /** @type {string} */ title) => {
            if (over.writeFails) throw new Error('db down');
            writes.push([id, title]);
        },
        generateChatTitle: async (/** @type {string} */ text) => {
            sentToModel.push(text);
            return over.generate ? over.generate() : ('generated' in over ? over.generated : 'New Chat');
        },
        shieldTitleContext: over.shield || (async (_id, /** @type {string} */ text) => ({ text, restore: (/** @type {string} */ t) => t })),
    };
    /** @param {{ title?: unknown, messages?: unknown[] } | null} conv @param {Record<string, unknown>} [result] */
    const run = (conv, result = {}) => titleAgentConversation({
        conv, result: { conversationId: 'c1', conversationLength: 2, ...result }, orgId: 'org1', userId: 'u1',
    }, deps);
    return { writes, sentToModel, run };
}

test('no model title: a new chat is named after its first message, in the person\'s own words', async () => {
    const h = harness({ generated: 'New Chat' });
    assert.equal(await h.run({ title: 'New Chat', messages: EXCHANGE }), FIRST);
    assert.deepEqual(h.writes, [['c1', FIRST]]);
});

test('a title model that throws, or cannot be shielded, still leaves a named chat', async () => {
    const thrown = harness({ generate: async () => { throw new Error('API error 401'); } });
    assert.equal(await thrown.run({ title: 'New Chat', messages: EXCHANGE }), FIRST);

    const unshielded = harness({ generated: 'Should not be asked', shield: async () => { throw new Error('token map unreadable'); } });
    assert.equal(await unshielded.run({ title: null, messages: EXCHANGE }), FIRST);
    assert.deepEqual(unshielded.sentToModel, [], 'nothing went to the title model unshielded');
});

test('a model title wins over the first message', async () => {
    const h = harness({ generated: 'Samenvatting verhuisplanning' });
    assert.equal(await h.run({ title: 'New Chat', messages: EXCHANGE }), 'Samenvatting verhuisplanning');
    assert.deepEqual(h.writes, [['c1', 'Samenvatting verhuisplanning']]);
});

test('the title model gets the Privacy Shield tokens; the stored title has the real values', async () => {
    const messages = [{ role: 'user', content: 'Mail Jan about the lease' }, { role: 'assistant', content: 'Done.' }];
    const shield = async (_id, text) => ({ text: text.replace('Jan', '[person_1]'), restore: (t) => String(t).replace('[person_1]', 'Jan') });
    const titled = harness({ generated: 'Lease mail to [person_1]', shield });
    assert.equal(await titled.run({ title: 'New Chat', messages }), 'Lease mail to Jan');
    assert.deepEqual(titled.sentToModel, ['Mail [person_1] about the lease']);

    const fallback = harness({ generated: 'New Chat', shield });
    assert.equal(await fallback.run({ title: 'New Chat', messages }), 'Mail Jan about the lease');
});

test('a title somebody chose is never replaced by the first message', async () => {
    const h = harness({ generated: 'New Chat' });
    const messages = [...EXCHANGE, { role: 'user', content: 'En de kosten?' }, { role: 'assistant', content: '…' }];
    assert.equal(await h.run({ title: 'Verhuizing 2027', messages }, { conversationLength: 4 }), null);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.sentToModel, [], 'and no title is asked for between the refresh points');
});

test('a title taken from the first message may still become a model title on a later turn', async () => {
    const messages = [...EXCHANGE, { role: 'user', content: 'En de kosten?' }, { role: 'assistant', content: '…' }];
    const later = harness({ generated: 'Verhuisplanning en kosten' });
    assert.equal(await later.run({ title: FIRST, messages }, { conversationLength: 4 }), 'Verhuisplanning en kosten');

    const stillNoModel = harness({ generated: 'New Chat' });
    assert.equal(await stillNoModel.run({ title: FIRST, messages }, { conversationLength: 4 }), null);
    assert.deepEqual(stillNoModel.writes, [], 'the title it already has is not written again');
});

test('a turn a guardrail blocked or redacted does not name the chat', async () => {
    for (const result of [{ guardrailViolation: { rule: 'x' } }, { userMessageRedacted: true }]) {
        const h = harness({ generated: 'A title' });
        assert.equal(await h.run({ title: 'New Chat', messages: EXCHANGE }, result), null);
        assert.deepEqual(h.writes, []);
        assert.deepEqual(h.sentToModel, []);
    }
});

test('a message that was redacted or removed never becomes the title, on a later turn either', async () => {
    const h = harness({ generated: 'New Chat' });
    const messages = [
        { role: 'user', content: '[Message removed - policy violation]', isRedacted: true },
        { role: 'assistant', content: 'I cannot help with that.' },
        { role: 'user', content: 'Plan the office move' },
        { role: 'assistant', content: 'Here is a plan.' },
    ];
    assert.equal(await h.run({ title: 'New Chat', messages }, { conversationLength: 4 }), 'Plan the office move');
});

test('a first message without words (only an attachment) leaves the title alone', async () => {
    const h = harness({ generated: 'New Chat' });
    const messages = [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'x' } }] }, { role: 'assistant', content: 'A cat.' }];
    assert.equal(await h.run({ title: 'New Chat', messages }), null);
    assert.deepEqual(h.writes, []);
});

test('text parts of a message with an attachment name the chat', async () => {
    const h = harness({ generated: 'New Chat' });
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'What is in this photo?' }, { type: 'image_url', image_url: { url: 'x' } }] }, { role: 'assistant', content: 'A cat.' }];
    assert.equal(await h.run({ title: 'New Chat', messages }), 'What is in this photo?');
});

test('the refresh at 6, 10 and 20 messages still asks the model, and keeps the title when it has none', async () => {
    const messages = [...EXCHANGE, ...EXCHANGE, ...EXCHANGE];
    const refreshed = harness({ generated: 'Verhuizing: planning en kosten' });
    assert.equal(await refreshed.run({ title: 'Verhuisplanning', messages }, { conversationLength: 6 }), 'Verhuizing: planning en kosten');

    const noModel = harness({ generated: 'New Chat' });
    assert.equal(await noModel.run({ title: 'Verhuisplanning', messages }, { conversationLength: 6 }), null);
    assert.deepEqual(noModel.writes, []);
});

test('a title that cannot be stored, or a conversation that is gone, is not announced', async () => {
    const h = harness({ generated: 'New Chat', writeFails: true });
    assert.equal(await h.run({ title: 'New Chat', messages: EXCHANGE }), null);
    assert.equal(await harness().run(null), null);
});
