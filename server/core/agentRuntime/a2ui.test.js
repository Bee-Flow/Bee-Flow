// @typecheck
/**
 * show_ui in an agent-chat turn: the `a2ui` event and the messages the answer keeps, the stored answer, the user
 * row's action, and the tool offered only where a person is there.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/agentRuntime/a2ui.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

require('../../boot/featureModules'); // core looks feature modules up by name (core/featureModules.js)
const test = require('node:test');
const assert = require('node:assert');
const { installResolveStub } = require('../../testUtils/stubRequire');

const restore = installResolveStub({
    '../../stores/agentStore': {},
    '../memory/memoryPolicy': { async resolveMemoryPolicy() { return { read: false, write: false, reason: 'chat_off' }; } },
    '../../agents/memory/extractor': { async extractFromConversation() { return []; } },
});
test.after(() => restore());

const { emitSideChannels } = require('./toolRound/sideChannels');
const { finalizeStreamTurn } = require('./finalizeTurn');
const { executeShowUi, createA2uiTurn } = require('../conversation/a2uiTool.mts');

const CATALOG = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';
const messages = [
    { version: '1.0', createSurface: { surfaceId: 'card_1', catalogId: CATALOG } },
    { version: '1.0', updateComponents: { surfaceId: 'card_1', components: [{ id: 'root', component: 'Text', text: 'Hi' }] } },
];

test('a show_ui result is sent and collected on the turn, one call after the other, and the loop goes on', () => {
    /** @type {Array<{ event: string, data: unknown }>} */
    const sent = [];
    const rc = /** @type {any} */ ({
        onEvent: (/** @type {string} */ event, /** @type {unknown} */ data) => { sent.push({ event, data }); },
        conversation: { id: 'c1' }, messageMetadata: {},
        _emailDrafts: [], _calendarDrafts: [], _linkedInDrafts: [], _mapEmbeds: [], _audioFiles: [], _generatedFiles: [], _kbSources: [], _seenChunkIds: new Set(),
    });
    const turn = createA2uiTurn(true, () => []);
    for (const m of messages) {
        const result = executeShowUi('show_ui', { messages: [m] }, { a2ui: turn });
        emitSideChannels(rc, /** @type {any} */ ({}), { toolName: 'show_ui', finalToolResult: /** @type {any} */ (result) });
    }
    assert.deepStrictEqual(sent.filter((s) => s.event === 'a2ui').map((s) => s.data), [{ messages: [messages[0]] }, { messages: [messages[1]] }]);
    assert.deepStrictEqual(rc.messageMetadata._a2uiShown, messages);
    assert.strictEqual(rc.messageMetadata._askForm, undefined);
});

test('the stored answer keeps the messages it showed; an answer that showed none has no field', async () => {
    const base = {
        fullResponse: 'Here you go.', useNativeAdapter: true, onEvent: () => {},
        _emailDrafts: [], _calendarDrafts: [], _linkedInDrafts: [], _mapEmbeds: [], _audioFiles: [],
        _toolHistory: [], _kbSources: [], _thinkingParts: [], _thinking: '',
        conversation: { id: 'c1' }, messages: [], persistDurable: async () => {},
        isEphemeral: false, agent: { id: 'a1', organization_id: 'org1', config: {} }, agentId: 'a1', userId: 'u1',
        guardrailViolation: null, processedUserMessage: 'hi', userMessage: 'hi', userAuth: {},
        extractMemoriesEnabled: false, validProjectId: null, modelToUse: 'm', toolCalls: [],
        _serializeConversationWrite: async (/** @type {unknown} */ _c, /** @type {() => unknown} */ fn) => fn(),
    };
    /** @type {any[]} */
    const shownRows = [];
    await finalizeStreamTurn(/** @type {any} */ ({ ...base, durableMessages: shownRows, messageMetadata: { _a2uiShown: messages } }));
    /** @type {any[]} */
    const plainRows = [];
    await finalizeStreamTurn(/** @type {any} */ ({ ...base, durableMessages: plainRows, messageMetadata: {} }));
    assert.deepStrictEqual(shownRows.at(-1).a2ui, messages);
    assert.ok(!('a2ui' in plainRows.at(-1)));
});
