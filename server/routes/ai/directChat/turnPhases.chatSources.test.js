/**
 * A turn tells the chat what its earlier files are worth (`chat_sources`), and
 * keeps the same list for the stored answer.
 *
 * Run: cd server && node --test routes/ai/directChat/turnPhases.chatSources.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { announceChatSources } = require('./turnPhases');

function turnWith(/** @type {unknown[]} */ resolvedHistory) {
    /** @type {Array<{ event: string, data: any }>} */
    const events = [];
    const turn = { resolvedHistory, chatSources: [], send: (/** @type {string} */ event, /** @type {unknown} */ data) => { events.push({ event, data }); } };
    return { turn, events };
}

test('earlier files: one chat_sources event, and the turn keeps the list', () => {
    const { turn, events } = turnWith([
        { role: 'user', content: 'kijk hiernaar', attachments: [{ name: 'Planning.docx', type: 'application/msword', extractedText: 'tekst', read: { state: 'read' } }] },
        { role: 'assistant', content: 'ok' },
    ]);
    announceChatSources(turn, 'me');
    assert.deepStrictEqual(events, [{ event: 'chat_sources', data: { files: [{ name: 'Planning.docx', state: 'ready' }] } }]);
    assert.deepStrictEqual(turn.chatSources, [{ name: 'Planning.docx', state: 'ready' }]);
});

test('no earlier files: no event', () => {
    const { turn, events } = turnWith([{ role: 'user', content: 'hoi' }]);
    announceChatSources(turn, 'me');
    assert.deepStrictEqual(events, []);
    assert.deepStrictEqual(turn.chatSources, []);
});
