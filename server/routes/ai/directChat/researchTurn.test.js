/**
 * An Investigate turn (POST /ai/chat/direct/stream, `modelTier: 'swarm'`) through the real route, the real turn
 * pipeline and the real stores on PGlite (testUtils/routeHarness `pg`), as streamTurn.incognito.test.js does.
 * Swapped on their module objects: the provider (a fake adapter that streams the answer and gives researchers their
 * notes), the forced-tool call of the planner and the gap check, the tool executor of the researchers (one search
 * card), the beta lookup, the subscription check and the Privacy Shield guard call.
 *
 * Pinned:
 *   - the subscription check runs for `chat` and then for `swarm`;
 *   - the input gate runs first: the planner gets the PII-tokenised message;
 *   - `conversation_created` comes before `swarm_started`, and the run ends with `swarm_completed` before `done`;
 *   - the stored answer has the finished investigation, `modelTier: 'swarm'` and the researchers' search card;
 *   - a retry with `history` replaces the earlier pair instead of adding one;
 *   - the conversation meta has no hive mind;
 *   - the chat is named;
 *   - the writer's usage row and the research rows carry the run id;
 *   - without the beta the request is a 403 `research_not_enabled` before anything runs.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/ai/directChat/researchTurn.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../../../testUtils/routeHarness');
const { makeSwaps } = require('../../../testUtils/swaps');
const { tool, swapFakeProvider } = require('../../../testUtils/directChatRoute.testkit');
const { parseSse } = require('../../../testUtils/builderStreamHarness');
const { ladderPglite } = require('../../../testUtils/pgliteTemplate');

const seen = { forced: /** @type {Array<{ name: string, messages: any[] }>} */ ([]), limits: /** @type {string[]} */ ([]), chats: 0, streams: 0 };
const state = { beta: true };

const CARD = { query: 'btw tarief', mode: 'web', searchedAt: '2026-12-10T10:00:00.000Z', sources: [{ url: 'https://www.belastingdienst.nl/btw', title: 'Btw', host: 'www.belastingdienst.nl' }] };
const PLAN = {
    mode: 'research', reason: 'facts', title: 'Btw-tarief', language: 'Dutch', complexity: 'simple', context: '',
    steps: [{ question: 'Welk btw-tarief geldt?', lookFor: 'het tarief', sources: ['web'], depth: 'lookup' }],
};

const fakeAdapter = {
    name: 'fake',
    /** The writer: the normal streamed round. */
    async stream(_key, _url, _model, _messages, _options, cb) {
        seen.streams++;
        cb('text', { text: 'Het tarief is 21% ([Belastingdienst](https://www.belastingdienst.nl/btw)).' });
        cb('done', { usage: { input_tokens: 30, output_tokens: 12 } });
    },
    /** The researchers: one search, then the notes. */
    async chat(_key, _url, _model, messages) {
        seen.chats++;
        const searched = messages.some((m) => m.role === 'tool');
        if (!searched) return { toolCalls: [{ id: 'c1', type: 'function', function: { name: 'agent_search', arguments: '{"queries":["btw tarief"]}' } }], usage: { prompt_tokens: 5, completion_tokens: 2 } };
        return { content: 'Het algemene tarief is 21% (https://www.belastingdienst.nl/btw).', usage: { prompt_tokens: 9, completion_tokens: 4 } };
    },
};

const swaps = makeSwaps();
test.after(() => swaps.restore());

function swapSeams() {
    swapFakeProvider(swaps, fakeAdapter);
    swaps.swap(require('../../../core/tools/directChatToolStack'), 'buildDirectChatToolStack', async () => ({ tools: [tool('agent_search'), tool('read_url')], n8nOrgId: null }));
    swaps.swap(require('../../../agents/memory/extractor'), 'extractFromConversation', async () => []);
    swaps.swap(require('../../../core/entitlements/betaFeatures'), 'userHasBetaFeature', async (/** @type {string} */ _u, /** @type {string} */ feature) => feature !== 'swarm' || state.beta);
    const limits = require('../../../core/entitlements/limits');
    swaps.swap(limits, 'checkSubscriptionLimits', async (/** @type {unknown} */ _org, /** @type {string} */ type) => { seen.limits.push(type); return null; });
    swaps.swap(require('../../../core/llm/llmClient'), 'chatForcedTool', async (/** @type {string} */ _model, /** @type {any[]} */ messages, /** @type {any} */ toolDef) => {
        const name = toolDef.function.name;
        seen.forced.push({ name, messages });
        return { structured: name === 'submit_research_plan' ? PLAN : { complete: true, followUps: [], conflicts: [] }, usage: { prompt_tokens: 3, completion_tokens: 1 } };
    });
    // The researchers' tool calls: one search that hands its card, as agent_search does.
    swaps.swap(require('../../../usecases/ai/directChat/toolExec'), 'executeDirectChatToolCall', async (/** @type {any} */ call, /** @type {any} */ ctx) => {
        require('../../../core/webSearch/searchCard.mts').handCard(ctx.onWebResults, CARD);
        return { role: 'tool', tool_call_id: call.id, content: 'Belastingdienst: algemeen tarief 21% https://www.belastingdienst.nl/btw' };
    });
    swaps.swap(require('../../../core/privacy/orgShield'), 'resolveShieldFor', async () => ({ enabled: true, dlpEnabled: false, piiDetectionAction: 'tokenize' }));
    swaps.swap(require('../../../core/privacy/piiDetection'), 'validateInputForPii', async () => ({
        entities: [{ label: 'person', category: 'person' }],
        tokenMap: { '[person_1]': 'Ada Example' },
        tokenizedText: 'Welk btw-tarief betaalt [person_1]?',
    }));
}

const pg = ladderPglite();
const { api } = h.routeUnderTest(test, '/ai', () => { swapSeams(); return require('./streamTurn'); }, { pg });
const post = (/** @type {Record<string, unknown>} */ body) => api.call('POST', '/ai/chat/direct/stream', { body });
const eventsOf = (/** @type {unknown} */ text) => parseSse(String(text || ''));
/** Usage rows and titles are written after `done`; give them a moment to land. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 300));

test.beforeEach(() => { seen.forced.length = 0; seen.limits.length = 0; seen.chats = 0; seen.streams = 0; state.beta = true; });

/** The stored messages of a conversation, oldest first. @param {string} convId */
async function storedMessages(convId) {
    const { rows } = await pg.query('SELECT role, content, meta_json FROM conversation_messages WHERE conversation_id = $1 ORDER BY seq ASC', [convId]);
    return rows.map((r) => ({ role: r.role, content: r.content, ...JSON.parse(r.meta_json || '{}') }));
}

test('an Investigate turn runs inside the chat pipeline and stores its investigation with the answer', async () => {
    const res = await post({ message: 'Welk btw-tarief betaalt Ada Example?', modelTier: 'swarm' });
    await settled();
    assert.strictEqual(res.status, 200, res.text);
    const events = eventsOf(res.text);
    const names = events.map((e) => e.event);

    assert.deepStrictEqual(seen.limits, ['chat', 'swarm']);
    const plannerUser = seen.forced.find((f) => f.name === 'submit_research_plan').messages.filter((m) => m.role === 'user').map((m) => String(typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
    assert.ok(plannerUser.includes('[person_1]') && !plannerUser.includes('Ada Example'), `the planner got the untokenised message: ${plannerUser}`);

    const created = names.indexOf('conversation_created');
    assert.ok(created >= 0 && created < names.indexOf('swarm_started'), names.join(' '));
    assert.ok(names.indexOf('swarm_completed') < names.indexOf('done'), names.join(' '));
    assert.ok(names.includes('web_results'), 'the researcher\'s card reached the stream');
    assert.strictEqual(seen.streams, 1, 'the writer is the normal streamed round');

    const convId = events.find((e) => e.event === 'done').data.conversationId;
    const rows = await storedMessages(convId);
    assert.deepStrictEqual(rows.map((r) => r.role), ['user', 'assistant']);
    const answer = rows[1];
    assert.strictEqual(answer.modelTier, 'swarm');
    assert.strictEqual(answer.swarm?.version, 2);
    assert.strictEqual(answer.swarm.state, 'done');
    assert.deepStrictEqual(answer.swarm.citations, { links: 1, matched: 1, unmatched: [] });
    assert.deepStrictEqual(answer.webSearches.map((c) => c.query), ['btw tarief']);

    const { rows: [conv] } = await pg.query('SELECT title, meta_json FROM direct_conversations WHERE id = $1', [convId]);
    assert.ok(conv.title, 'the chat is named');
    const meta = JSON.parse(conv.meta_json || '{}');
    assert.strictEqual(meta.hiveMind ?? null, null);

    const runId = answer.swarm.runId;
    const { rows: usage } = await pg.query('SELECT agent_type, agent_id, swarm_run_id FROM ai_usage_log WHERE conversation_id = $1', [convId]);
    const writer = usage.find((u) => u.agent_type === 'chat');
    assert.strictEqual(writer?.swarm_run_id, runId, 'the writer\'s row carries the run');
    assert.ok(usage.filter((u) => u.agent_type === 'swarm').every((u) => u.swarm_run_id === runId));
    assert.ok(usage.some((u) => u.agent_id === 'research:researcher:s1'));

    // A second question, then a retry of it with the history up to the first answer: the second pair is replaced.
    const second = await post({ message: 'En het lage tarief?', modelTier: 'swarm', conversationId: convId });
    await settled();
    assert.strictEqual(second.status, 200, second.text);
    const secondRun = (await storedMessages(convId))[3].swarm.runId;
    const retry = await post({
        message: 'En het lage tarief?', modelTier: 'swarm', conversationId: convId,
        history: [{ role: 'user', content: 'Welk btw-tarief betaalt Ada Example?' }, { role: 'assistant', content: rows[1].content }],
    });
    await settled();
    assert.strictEqual(retry.status, 200, retry.text);
    const after = await storedMessages(convId);
    assert.deepStrictEqual(after.map((r) => r.role), ['user', 'assistant', 'user', 'assistant'], 'the retry replaced the pair');
    assert.strictEqual(after[1].swarm.runId, runId, 'the first investigation is kept');
    assert.notStrictEqual(after[3].swarm.runId, secondRun, 'the new investigation is stored');
});

test('without the beta: a 403 research_not_enabled before anything runs', async () => {
    state.beta = false;
    const res = await post({ message: 'Welk btw-tarief?', modelTier: 'swarm' });
    assert.strictEqual(res.status, 403, res.text);
    assert.strictEqual(res.body.code, 'research_not_enabled');
    assert.ok(res.body.error);
    assert.deepStrictEqual(seen.limits, []);
    assert.strictEqual(seen.chats + seen.streams, 0);
});
