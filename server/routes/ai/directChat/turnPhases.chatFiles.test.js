/**
 * A direct-chat turn with earlier files: on a model that takes tools it offers
 * read_file (and view_image when the model sees images) and lists the files
 * once in the volatile system block; a model without tools gets neither (it
 * keeps the replay). The agent path makes the same choice (turnPrepare).
 *
 * Run: cd server && node --test routes/ai/directChat/turnPhases.chatFiles.test.js
 */

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const { offerChatFiles, filesOnDemandFor } = require('./turnPhases');
const agentPrepare = require('../../../core/agentRuntime/chatStream/turnPrepare');

const history = () => [
    { role: 'user', content: 'kijk', attachments: [
        { name: 'Contract.pdf', type: 'application/pdf', extractedText: '[Contract.pdf]\n---\n[Page 1]\nService agreement\n---', read: { state: 'read', pages: 30 } },
        { name: 'photo.png', type: 'image/png', storageKey: 'users/me/images/p.png' },
    ] },
    { role: 'assistant', content: 'ok' },
];

function turnWith({ filesOnDemand = true, vision = true } = {}) {
    return {
        resolvedHistory: history(), chatFiles: [], filesOnDemand,
        directChatTools: [{ function: { name: 'web_search' } }],
        volatileMessage: { role: 'system', content: 'Now: 10:00' },
        adapter: { supportsVision: () => vision }, modelId: 'm',
    };
}

const names = (/** @type {{ directChatTools: Array<{ function?: { name?: string } }> }} */ turn) => turn.directChatTools.map(t => t.function?.name);

test('on demand: the file tools and the list of files', () => {
    const turn = turnWith();
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search', 'read_file', 'view_image']);
    assert.match(turn.volatileMessage.content, /^Now: 10:00\n\nFiles in this conversation/);
    assert.match(turn.volatileMessage.content, /- Contract\.pdf \(PDF, 30 pages\): readable with read_file\. Starts: "Service agreement"/);
    assert.match(turn.volatileMessage.content, /- photo\.png \(image\): readable with view_image\./);
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search', 'read_file', 'view_image'], 'offered once');
});

test('a model that does not see images gets no view_image', () => {
    const turn = turnWith({ vision: false });
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search', 'read_file']);
});

test('a model without tools: no file tools, no list (it keeps the replay)', () => {
    const turn = turnWith({ filesOnDemand: false });
    offerChatFiles(turn, 'me');
    assert.deepStrictEqual(names(turn), ['web_search']);
    assert.strictEqual(turn.volatileMessage.content, 'Now: 10:00');
    assert.strictEqual(turn.chatFiles.length, 2, 'the files are still known to the turn');
});

test('which models read files on demand', () => {
    assert.strictEqual(filesOnDemandFor({ directChatTools: [], config: { providerType: 'openai' }, modelId: 'gpt-5' }), true);
    assert.strictEqual(filesOnDemandFor({ directChatTools: [], config: { providerType: 'eugpt' }, modelId: 'eugpt-auto' }), false);
    assert.strictEqual(filesOnDemandFor({ directChatTools: undefined, config: { providerType: 'openai' }, modelId: 'gpt-5' }), false);
});

test('agent chat: the same tools and list from the stored conversation', () => {
    const tools = [{ type: 'function', function: { name: 'kb_search' } }];
    const list = agentPrepare.offerChatFiles(tools, { messages: history() }, 'someone', { filesOnDemand: true, vision: false });
    assert.deepStrictEqual(tools.map(t => t.function?.name), ['kb_search', 'read_file']);
    assert.match(list, /Files in this conversation/);
    const none = [];
    assert.strictEqual(agentPrepare.offerChatFiles(none, { messages: history() }, 'someone', { filesOnDemand: false }), '');
    assert.deepStrictEqual(none, []);
});
