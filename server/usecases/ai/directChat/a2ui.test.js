// @typecheck
/**
 * show_ui in a direct-chat turn: the `a2ui` event and the messages the answer keeps, the stored answer and user
 * rows, the model's copy of the result, and the turn body's two new fields.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/a2ui.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const { emitToolResultEvents } = require('./toolResultEvents');
const { buildAssistantRow, buildUserRow } = require('./finalizeRows');
const { compactToolResultForLLM } = require('./toolModelCopy.mts');
const { DirectTurnBody } = require('../../../routes/ai/directChat/turnSchema');
const { executeShowUi, createA2uiTurn } = require('../../../core/conversation/a2uiTool.mts');

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const messages = [
    { version: '1.0', createSurface: { surfaceId: 'card_1', catalogId: CATALOG } },
    { version: '1.0', updateComponents: { surfaceId: 'card_1', components: [{ id: 'root', component: 'Text', text: 'Hi' }] } },
];

test('a show_ui result goes to the client and into the turn, in order, and the turn does not stop', () => {
    /** @type {Array<{ event: string, data: unknown }>} */
    const sent = [];
    const turn = /** @type {any} */ ({ send: (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push({ event, data }); }, collectedEmailDrafts: [], collectedCalendarDrafts: [], generatedAudio: [], generatedFiles: [], a2uiShown: [], askForm: null });
    const context = { a2ui: createA2uiTurn(true, () => []) };
    const result = executeShowUi('show_ui', { messages: [messages[0]] }, context);
    const second = executeShowUi('show_ui', { messages: [messages[1]] }, context);
    emitToolResultEvents(turn, [{ _toolName: 'show_ui', _toolResult: /** @type {any} */ (result) }], { streamed: true });
    emitToolResultEvents(turn, [{ _toolName: 'show_ui', _toolResult: /** @type {any} */ (second) }], { streamed: true });
    assert.deepStrictEqual(sent.filter((s) => s.event === 'a2ui').map((s) => s.data), [{ messages: [messages[0]] }, { messages: [messages[1]] }]);
    assert.deepStrictEqual(turn.a2uiShown, messages);
    assert.strictEqual(turn.askForm, null, 'unlike ask_user nothing stops the loops');
});

test('the stored answer keeps every message shown, and the user row keeps the action a button sent', () => {
    const row = buildAssistantRow(/** @type {any} */ ({
        fullContent: 'Here you go.', modelId: 'm', resolvedTier: 'standard', modelTier: 'standard', tokenisationInfo: null,
        memoryUsed: [], thinkingParts: [], thinkingContent: '', convId: null, generatedImages: [], generatedAudio: [],
        generatedFiles: [], collectedEmailDrafts: [], collectedCalendarDrafts: [], collectedMapEmbeds: [],
        collectedToolHistory: [], sessionSkills: [], kbSources: [], a2uiShown: messages,
    }));
    assert.deepStrictEqual(row.a2ui, messages);
    const plain = buildAssistantRow(/** @type {any} */ ({
        fullContent: 'x', modelId: 'm', resolvedTier: 'standard', modelTier: 'standard', tokenisationInfo: null,
        memoryUsed: [], thinkingParts: [], thinkingContent: '', convId: null, generatedImages: [], generatedAudio: [],
        generatedFiles: [], collectedEmailDrafts: [], collectedCalendarDrafts: [], collectedMapEmbeds: [],
        collectedToolHistory: [], sessionSkills: [], kbSources: [], a2uiShown: [],
    }));
    assert.ok(!('a2ui' in plain));
    const a2uiAction = { name: 'book', surfaceId: 'card_1', sourceComponentId: 'go', timestamp: '2026-12-06T10:00:00Z', context: {} };
    const base = { moderationViolation: false, tokenizedMessage: 'Book', persistedAttachments: [], _userPrivacyMeta: null, piiTokenMap: null };
    assert.deepStrictEqual(buildUserRow(/** @type {any} */ ({ ...base, a2uiAction })).a2uiAction, a2uiAction);
    assert.ok(!('a2uiAction' in buildUserRow(/** @type {any} */ (base))));
    assert.ok(!('a2uiAction' in buildUserRow(/** @type {any} */ ({ ...base, a2uiAction, moderationViolation: true }))));
});

test('the model reads which surface was shown, not the messages', () => {
    const copy = JSON.stringify(compactToolResultForLLM(executeShowUi('show_ui', { messages }, undefined)));
    assert.match(copy, /card_1/);
    assert.doesNotMatch(copy, /"text":"Hi"/);
});

test('the turn body takes the a2uiUi flag and an action of any shape (the server cuts it)', () => {
    const ok = DirectTurnBody.safeParse({ message: 'x', a2uiUi: true, a2uiAction: { name: 'book' } });
    assert.equal(ok.success, true);
    assert.equal(ok.data.a2uiUi, true);
    assert.equal(DirectTurnBody.safeParse({ message: 'x', a2uiUi: 'yes please' }).success, false);
});

test('a turn whose whole answer is a card keeps the card as the answer: no empty-answer line, no retry call', async () => {
    const { guardEmptyResponse } = require('./finalizeContent');
    /** @type {Array<{ event: string, data: any }>} */
    const sent = [];
    let retries = 0;
    const turn = /** @type {any} */ ({
        fullContent: '', displayContent: '', modelId: 'claude-sonnet-4-5', config: { providerType: 'claude' }, thinkingContent: 'thought about it',
        notebookWriteCommitted: false, collectedToolHistory: [{ name: 'show_forecast' }], generatedFiles: [], a2uiShown: messages, askForm: null,
        req: { acceptsLanguages: () => ['en'] }, userId: 'u1', convId: null, messages: [], chatOptions: {},
        adapter: { chat: async () => { retries += 1; return { content: 'a text copy of the card' }; } },
        send: (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push({ event, data }); },
    });
    const out = await guardEmptyResponse(turn);
    assert.strictEqual(retries, 0, 'no paid retry without thinking');
    assert.strictEqual(out.fullContent, 'The answer is in the card below.');
    assert.doesNotMatch(out.fullContent, /No answer came back/);
    assert.deepStrictEqual(sent.filter((s) => s.event === 'content_replace').map((s) => s.data.text), ['The answer is in the card below.']);
});
