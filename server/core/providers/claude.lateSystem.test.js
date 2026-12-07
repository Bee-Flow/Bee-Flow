// @typecheck strict
/**
 * Where the Claude adapter puts system messages that are not the first one.
 *
 * Prompt assembly sends `[stable, …history, volatile, user]`: the volatile
 * block (clock, memories, KB chunks, step guards) changes every turn. Lifting
 * it into top-level `system` (the old behaviour) put it in front of the whole
 * history, so the cached history missed on every turn, and on the models with
 * preserved thinking every replayed thinking block failed the conversation
 * check (a system prompt that changed after the block was written).
 *
 * Now only the first system message is top-level `system`. Every later one
 * goes after the current user message: as a mid-conversation `role:'system'`
 * message on the models that take one, folded into that user message as a
 * text block on the others.
 *
 * Run: cd server && node --test core/providers/claude.lateSystem.test.js
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const ClaudeProvider = require('./claude');
const { LATE_SYSTEM_FRAME } = require('./claude/lateSystem.mts');

const p = new ClaudeProvider();

/** @param {any} params */
const systemTexts = (params) => (params.system || []).map((/** @type {any} */ b) => b.text);
/** @param {any} m */
const roleOf = (m) => m.role;

const STABLE = { role: 'system', content: 'You are the stable identity block.' };

test('mid-conversation model: the volatile block follows the current user message as role system', () => {
    const vol = { role: 'system', content: 'Now: 10:41\nMemories: x' };
    const params = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', [
        STABLE,
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        vol,
        { role: 'user', content: 'q2' },
    ], { reasoningEffort: 'low' }));
    assert.deepEqual(systemTexts(params), [STABLE.content]);
    assert.deepEqual(params.messages.map(roleOf), ['user', 'assistant', 'user', 'system']);
    assert.deepEqual(params.messages[3], { role: 'system', content: vol.content });
});

test('turn 1 and turn 2 send the same top-level system and the same history prefix', () => {
    const turn1 = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', [
        STABLE, { role: 'system', content: 'Now: 10:40' }, { role: 'user', content: 'q1' },
    ], {}));
    const turn2 = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', [
        STABLE, { role: 'user', content: 'q1' }, { role: 'assistant', content: 'a1' },
        { role: 'system', content: 'Now: 10:41' }, { role: 'user', content: 'q2' },
    ], {}));
    assert.deepEqual(turn1.system, turn2.system, 'system must be byte-identical across turns');
    assert.deepEqual(turn1.messages.map(roleOf), ['user', 'system']);
    assert.equal(turn2.messages[0].role, 'user');
});

test('tool loop: the block sits between the user message and the tool chain', () => {
    const params = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', [
        STABLE,
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'system', content: 'Now: 10:41' },
        { role: 'user', content: 'q2' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'tu_1', type: 'function', function: { name: 'kb_search', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'tu_1', content: 'found' },
        { role: 'system', content: 'Stop calling that tool and answer.' },
    ], { reasoningEffort: 'low' }));
    assert.deepEqual(params.messages.map(roleOf), ['user', 'assistant', 'user', 'system', 'assistant', 'user', 'system']);
    assert.equal(params.messages[5].content[0].type, 'tool_result');
    assert.equal(params.messages[6].content, 'Stop calling that tool and answer.');
    assert.deepEqual(systemTexts(params), [STABLE.content]);
});

test('two late blocks in a row become one system message', () => {
    const params = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', [
        STABLE, { role: 'system', content: 'A' }, { role: 'system', content: 'B' }, { role: 'user', content: 'q' },
    ], {}));
    assert.deepEqual(params.messages, [{ role: 'user', content: 'q' }, { role: 'system', content: 'A\n\nB' }]);
});

test('a model without mid-conversation system messages gets the block folded into the user message', () => {
    const params = /** @type {any} */ (p._buildSdkParams('claude-sonnet-5', [
        STABLE,
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'system', content: 'Now: 10:41' },
        { role: 'user', content: 'q2' },
    ], {}));
    assert.deepEqual(systemTexts(params), [STABLE.content]);
    assert.deepEqual(params.messages.map(roleOf), ['user', 'assistant', 'user']);
    const last = params.messages[2].content;
    assert.equal(last[0].text, 'q2', 'the question stays first, so the cached prefix ends right after it');
    assert.equal(last[last.length - 1].text, `${LATE_SYSTEM_FRAME}\nNow: 10:41`);
});

test('folded after tool results on a model without mid-conversation system messages', () => {
    const params = /** @type {any} */ (p._buildSdkParams('claude-sonnet-5', [
        STABLE,
        { role: 'user', content: 'q' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'tu_1', type: 'function', function: { name: 'kb_search', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'tu_1', content: 'found' },
        { role: 'system', content: 'Answer now.' },
    ], {}));
    const last = params.messages[params.messages.length - 1];
    assert.equal(last.role, 'user');
    assert.equal(last.content[0].type, 'tool_result');
    assert.equal(last.content[last.content.length - 1].text, `${LATE_SYSTEM_FRAME}\nAnswer now.`);
});

test('a late block with no user message before it is lifted into system, as before', () => {
    const params = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', [
        STABLE, { role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }, { role: 'system', content: 'late' },
    ], {}));
    assert.deepEqual(systemTexts(params), [STABLE.content, 'late']);
    assert.deepEqual(params.messages.map(roleOf), ['user', 'assistant']);
});

test('a single system message is still the cached top-level system', () => {
    const params = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', [STABLE, { role: 'user', content: 'q' }], {}));
    assert.deepEqual(params.system, [{ type: 'text', text: STABLE.content, cache_control: { type: 'ephemeral', ttl: '1h' } }]);
    assert.deepEqual(params.messages, [{ role: 'user', content: 'q' }]);
});

test('a first-turn tool loop caches its tool result from round 2 on', () => {
    // [user, assistant(tool_use), user(tool_result)] is three messages: the
    // old `length >= 4` gate re-billed a large fetched page in round 2.
    const params = /** @type {any} */ (p._buildSdkParams('claude-sonnet-5', [
        STABLE,
        { role: 'user', content: 'read this page' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'tu_1', type: 'function', function: { name: 'read_url', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'tu_1', content: 'a long page' },
    ], {}));
    assert.equal(params.messages.length, 3);
    assert.deepEqual(params.messages[2].content[0].cache_control, { type: 'ephemeral' });
});

test('the history breakpoint stays on the user message before the block', () => {
    const params = /** @type {any} */ (p._buildSdkParams('claude-opus-5-5', [
        STABLE,
        { role: 'user', content: 'q1' }, { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' }, { role: 'assistant', content: 'a2' },
        { role: 'system', content: 'Now' }, { role: 'user', content: 'q3' },
    ], {}));
    const q3 = params.messages[4];
    assert.equal(q3.role, 'user');
    assert.deepEqual(q3.content[0].cache_control, { type: 'ephemeral' });
    assert.equal(typeof params.messages[5].content, 'string', 'no cache_control on the system message');
});
