/**
 * BFSF-354 — the notebook chat honours the Privacy Shield's tool block lists,
 * as direct chat and the agent loop do:
 *
 *   - a tool whose arguments carry a category on the "Outside tools" / "Own
 *     server" list is refused and never run. The check reads the values the
 *     call really carries: the notebook dispatches in token space and restores
 *     real values at its own write boundary (document edits, new sources), so
 *     document edits and web searches are checked on the restored values;
 *   - what the model reads of a tool result has those categories stripped;
 *   - the knowledge-base passages the turn injects without a tool call are
 *     stripped against the "Own server" list, as notebook_kb_search results are.
 *
 * It did none of it. A real server with the router mounted; dependencies are
 * stubbed through testUtils/stubRequire (notebookChat.testkit.js) and the real gate runs with its
 * detector injected (the real orgShield classifies the tools). Synthetic data.
 *
 * Run: cd server && node --test routes/ai/notebookChat.toolPiiGate.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../testUtils/stubRequire');
const {
    SYNTH_EMAIL, OWN_SERVER_EMAIL, SIGNED_IN, REFUSED_FOR_EMAIL, gateFixture, resetFixture,
    injectEmailDetector, streamingToolCallProvider, serveRouter, postJson, kbChatGateTests,
} = require('../../testUtils/toolPiiGateHarness');
const { unavailableShieldPolicy } = require('../../core/privacy/shieldAvailability');
const { notebookChatStubs } = require('./notebookChat.testkit');

const fx = gateFixture({ tokenMap: {}, kbSearches: [], webSearches: [], systemPrompts: [], resultScans: [] });

const restoreTokens = (text, map) => Object.entries(map || {}).reduce((s, [tok, real]) => s.split(tok).join(real), String(text));
const piiDetectionStub = { restoreTokens, restoreTokensInRichText: restoreTokens };

const restore = installResolveStub(notebookChatStubs(fx, {
    '../../core/providers': streamingToolCallProvider(fx),
    '../../core/kb/notebookKnowledgeSearch': {
        searchNotebookKB: async () => ({
            chunks: [{ content: `billing: ${SYNTH_EMAIL}` }],
            citations: [{ title: 'Contacts', content: `billing: ${SYNTH_EMAIL}`, score: 0.9 }],
            contextPrompt: `### Source 1: Contacts\nbilling: ${SYNTH_EMAIL}`,
        }),
        executeNotebookKBSearchTool: async (args) => { fx.kbSearches.push(args); return { chunks: [{ content: `write to ${SYNTH_EMAIL}` }] }; },
    },
    '../../integrations/agentSearchEgress': {
        runAgentSearchWithEgress: async (_name, args) => {
            fx.webSearches.push(args);
            if (fx.afterDispatch) fx.afterDispatch();
            return { results: [`hit ${fx.webEmail}`] };
        },
    },
    '../../core/privacy/orgShield': {
        resolveShieldFor: async () => {
            fx.policyReads++;
            if (fx.unavailableAfter !== null && fx.policyReads > fx.unavailableAfter) throw unavailableShieldPolicy();
            return fx.shield;
        },
    },
    '../../core/dlp/attachmentScanner': {
        scanAttachmentText: async ({ text, filename, orgShield }) => {
            if (filename === 'agent_search-result') {
                fx.resultScans.push(orgShield);
                if (fx.scannerFails) throw new Error('test scan failure');
                if (fx.scannerBlocks) return { action: 'block', text: null };
            }
            return { action: 'pass', text };
        },
    },
    '../../stores/guardrailEventStore': { logGuardrailEvent: async (row) => { fx.guardrailRows.push(row); } },
    '../../core/privacy/piiDetection': piiDetectionStub,
    '../privacy/piiDetection': piiDetectionStub,
}));

injectEmailDetector(require('../../core/privacy/toolPiiGate'));

const baseUrl = serveRouter(test, require('./notebookChat'), { prefix: '/ai', session: SIGNED_IN, restore });

const NOTEBOOK_SHIELD = { ...OWN_SERVER_EMAIL, rulesWithNames: [], scope: {} };

async function turn({
    shield = NOTEBOOK_SHIELD, toolCall, tokenMap = {}, afterDispatch = null, scannerBlocks = false,
    scannerFails = false, unavailableAfter = null, webEmail = SYNTH_EMAIL,
}) {
    resetFixture(fx, { shield, toolCall, tokenMap, afterDispatch, scannerBlocks, scannerFails, unavailableAfter, webEmail, policyReads: 0 });
    const res = await postJson(`${baseUrl()}/chat/notebook/stream`, { message: 'who handles billing?', notebookId: 'nb-1' });
    assert.strictEqual(res.status, 200, res.body);
    return res.body;
}

// Refused and stripped as in the webpage builder's chat.
kbChatGateTests(test, { fx, turn, kbTool: 'notebook_kb_search', source: 'notebook' });

// The notebook restores real values at its own write boundary, so those are
// what the gate checks.
test('a document edit is checked on the real value its token stands for', async () => {
    await turn({
        toolCall: { name: 'notebook_doc_replace', args: { find_text: 'contact', replace_text: 'contact [email_1]' } },
        tokenMap: { '[email_1]': SYNTH_EMAIL },
    });
    assert.match(fx.toolMessages[0].content, REFUSED_FOR_EMAIL);
});

// An existing notebook citation is shown to its owner before any web call.
// A distinct result lets us assert that the entire stream withholds the new value.
const WEB_EMAIL = 'retrieved@example.test';
const search = { toolCall: { name: 'agent_search', args: { query: 'billing contacts' } }, webEmail: WEB_EMAIL };

test('a newly enabled attachment rule withholds a blocked null result from the user and model', async () => {
    const policy = { ...NOTEBOOK_SHIELD, toolPiiPolicy: {}, privacyAction: 'block' };
    const streamed = await turn({
        shield: null, ...search, scannerBlocks: true, afterDispatch: () => { fx.shield = policy; },
    });
    assert.equal(fx.webSearches.length, 1);
    assert.deepEqual(fx.resultScans, [policy]);
    assert.match(streamed, /Tool result withheld/);
    assert.ok(!streamed.includes(WEB_EMAIL));
    assert.match(fx.toolMessages[0].content, /Tool result withheld/);
});

test('a result retrieved after protection is turned off skips the attachment scan', async () => {
    await turn({
        shield: NOTEBOOK_SHIELD, ...search, afterDispatch: () => { fx.shield = null; },
    });
    assert.equal(fx.webSearches.length, 1);
    assert.deepEqual(fx.resultScans, []);
    assert.ok(fx.toolMessages[0].content.includes(WEB_EMAIL));
});

test('an unavailable policy before dispatch runs no tool', async () => {
    const streamed = await turn({ shield: null, ...search, unavailableAfter: 1 });
    assert.equal(fx.webSearches.length, 0);
    assert.deepEqual(fx.toolMessages, []);
    assert.ok(!streamed.includes(WEB_EMAIL));
});

test('an unavailable result check after dispatch exposes no result and does not retry', async () => {
    // The initial check, arguments and attachment result checked successfully.
    const streamed = await turn({ shield: NOTEBOOK_SHIELD, ...search, unavailableAfter: 3 });
    assert.equal(fx.webSearches.length, 1);
    assert.equal(fx.resultScans.length, 1);
    assert.deepEqual(fx.toolMessages, []);
    assert.match(streamed, /Tool result withheld/);
    assert.ok(!streamed.includes(WEB_EMAIL));
});

test('a failed result scan honours the current failure mode before streaming or sending to the model', async () => {
    const blocked = await turn({ ...search, shield: null, scannerFails: true, afterDispatch: () => { fx.shield = NOTEBOOK_SHIELD; } });
    assert.match(blocked, /Tool result withheld/);
    assert.ok(!blocked.includes(WEB_EMAIL));
    assert.match(fx.toolMessages[0].content, /Tool result withheld/);
    assert.ok(!fx.toolMessages[0].content.includes(WEB_EMAIL));

    const allowed = await turn({ ...search, shield: { ...NOTEBOOK_SHIELD, piiFailureMode: 'fail_open' }, scannerFails: true });
    assert.ok(allowed.includes(WEB_EMAIL));
    assert.ok(fx.toolMessages[0].content.includes(WEB_EMAIL));
});
