/**
 * Notebook chat: in the archive a notebook is only read, by its owner too, so
 * the turn is offered no tool that changes it.
 *
 * Scaffolding: notebookChat.testkit.js. Synthetic data.
 *
 * Run: cd server && node --test routes/ai/notebookChat.archived.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../testUtils/stubRequire');
const { SIGNED_IN, gateFixture, resetFixture, serveRouter, postJson } = require('../../testUtils/toolPiiGateHarness');
const { notebookChatStubs } = require('./notebookChat.testkit');

const fx = gateFixture({ archived: false, offered: [] });

const restore = installResolveStub(notebookChatStubs(fx, {
    '../../stores/notebookStore': { getNotebook: async () => ({ id: 'nb-1', name: 'Matter', role: 'owner', knowledgeBaseIds: [], documentMd: '', archived: fx.archived }) },
    '../../core/aiAgent': { getProviderForModel: async () => ({ providerType: 'test', url: 'http://model.invalid', apiKey: 'k' }) },
    '../../core/providers': { getAdapter: () => ({ stream: async (_k, _u, _m, _msgs, opts, cb) => { fx.offered = (opts.tools || []).map((t) => t.function?.name); cb('text', { text: 'ok' }); } }) },
}));

const baseUrl = serveRouter(test, require('./notebookChat'), { prefix: '/ai', session: SIGNED_IN, restore });

async function offered(archived) {
    resetFixture(fx, { archived, offered: [] });
    const res = await postJson(`${baseUrl()}/chat/notebook/stream`, { message: 'shorten it', notebookId: 'nb-1' });
    assert.strictEqual(res.status, 200, res.body);
    return fx.offered;
}

test('the owner of a live notebook has it changed, of an archived one only read', async () => {
    assert.ok((await offered(false)).includes('notebook_doc_write'));
    const tools = await offered(true);
    assert.ok(tools.includes('notebook_doc_read'));
    assert.ok(!tools.some((name) => ['notebook_doc_write', 'notebook_doc_replace', 'notebook_add_source'].includes(name)), String(tools));
});
