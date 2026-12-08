// @typecheck strict
/**
 * contextBuilder — prompt-cache split.
 *
 * `buildSystemPrompt` returns two halves. The `stable` half becomes system[0],
 * the block the Claude adapter puts a 1-hour cache_control breakpoint on, so it
 * must be byte-identical across the turns of a conversation. The regression
 * this guards: a second-resolution `Now:` line and relevance-retrieved memories
 * were concatenated into that half, making every agent request a cache miss.
 *
 * Run: node --test core/agentRuntime/contextBuilder.test.js
 *
 * The DB-backed dependencies (tool hints, skills, house style) are mocked
 * through the require cache — same pattern as core/imageInline.test.js — so
 * this stays a pure prompt-shaping test with no Postgres.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const Module = require('module');

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'unit-test-session-secret-0123456789abcdef';

function mock(/** @type {string} */ id, /** @type {unknown} */ exports) {
    const p = require.resolve(id);
    const m = new Module(p);
    m.exports = exports;
    m.loaded = true;
    require.cache[p] = m;
}

mock('../integrations/integrationTools', { buildToolHint: async () => '\n\n[TOOLS]\nweb search available.' });
/** @type {{ systemPromptAddendum: string, staticCount: number, dynamicSkillIds: string[], tools: unknown[] }} */
const NO_SKILLS = { systemPromptAddendum: '', staticCount: 0, dynamicSkillIds: [], tools: [] };
/** What the skill injection answers; a test that needs skills sets it and puts it back. */
let skillAnswer = NO_SKILLS;
mock('../tools/skillInjection', {
    buildSkillInjection: async () => skillAnswer,
});
mock('../../stores/houseStyleStore', { getDefaultForOrg: async () => null });
// The open-document block reads through the store (readable for u1 only).
mock('../../stores/documentStore', {
    getDocument: async (/** @type {string} */ id, /** @type {string} */ userId) => (id === 'doc1' && userId === 'u1'
        ? { id: 'doc1', name: 'Offerte', docType: 'quote', bodyHtml: '<h1>Titel</h1><p>Inhoud <b>hier</b></p>' }
        : null),
});

const { buildSystemPrompt } = require('./contextBuilder');
const { systemPrefixFingerprint } = require('../llm/promptCacheStability');

const AGENT = { system_prompt: 'You are Bee Flow. It is {DateTime}.' };

const build = (over = {}) => buildSystemPrompt({
    agent: AGENT,
    tools: [],
    userId: 'u1',
    messageMetadata: { timezone: 'UTC' },
    memoryContext: '',
    isStrictKnowledge: false,
    ...over,
});

test('the stable half carries no clock', async () => {
    const { stable, volatile } = await build();

    assert.ok(!/\bNow:\s*\d/.test(stable), 'the Now: line must not reach the cached half');
    assert.ok(!/{DateTime}|{Time}/.test(stable), 'clock tags are consumed, not left literal');
    assert.match(volatile, /Now: \d{4}-\d{2}-\d{2}/, 'the timestamp rides the volatile half');
});

test('the stable half is byte-identical across turns that differ in memory and clock', async () => {
    const turn1 = await build({ memoryContext: '[MEMORY]\nUser prefers Dutch.' });
    const turn2 = await build({ memoryContext: '[MEMORY]\nUser is based in Utrecht.' });

    assert.strictEqual(
        systemPrefixFingerprint(turn1.stable),
        systemPrefixFingerprint(turn2.stable),
        'retrieved memory must not move the cached prefix',
    );
    assert.notStrictEqual(turn1.volatile, turn2.volatile, 'the volatile half is expected to differ');
    assert.ok(turn1.volatile.includes('prefers Dutch'));
    assert.ok(!turn1.stable.includes('prefers Dutch'), 'memory must not leak into the cached half');
});

test('the tool hint stays in the cached half', async () => {
    const { stable } = await build();
    assert.ok(stable.includes('[TOOLS]'), 'tool hints are stable per conversation and should be cached');
});

/** @param {string} name */
const toolNamed = (name) => ({ type: 'function', function: { name, description: name, parameters: {} } });
const NOTEBOOK_TOOLS = ['notebook_read', 'notebook_write', 'notebook_replace', 'notebook_insert'].map(toolNamed);

test('per-turn notebook selection stays out of the cached half', async () => {
    const meta = { timezone: 'UTC', notebookspaceContent: '' };
    const base = await build({ messageMetadata: meta, tools: NOTEBOOK_TOOLS });
    const withSel = await build({
        messageMetadata: { ...meta, notebookspaceSelection: 'the third paragraph' },
        tools: NOTEBOOK_TOOLS,
    });

    assert.strictEqual(base.stable, withSel.stable, 'a selection change must not move the cached prefix');
    assert.ok(withSel.volatile.includes('the third paragraph'));
    assert.ok(base.stable.includes('[NOTEBOOK OPEN]'), 'the static notebook rules stay cached');
});

test('no notebook blocks for an agent without the notebook tools, whatever the panel flags say', async () => {
    // The client sets the flags from the user's gates; a curated agent without
    // the workspace app, or one with external tools off, has no notebook_* tool.
    const meta = { timezone: 'UTC', notebookspaceAvailable: true, notebookspaceContent: '', notebookspaceSelection: 'the third paragraph' };
    const { stable, volatile } = await build({ messageMetadata: meta, tools: [toolNamed('kb_search')] });
    assert.ok(!stable.includes('[NOTEBOOK CAPABILITY]'));
    assert.ok(!stable.includes('[NOTEBOOK OPEN]'));
    assert.ok(!volatile.includes('[SELECTED TEXT IN NOTEBOOK]'));

    const offered = await build({ messageMetadata: meta, tools: NOTEBOOK_TOOLS });
    assert.ok(offered.stable.includes('[NOTEBOOK CAPABILITY]'));
});

test('strict-knowledge mode still prepends its constraint to the cached half', async () => {
    const { stable } = await build({ isStrictKnowledge: true });
    assert.match(stable, /^⚠️ CRITICAL OPERATIONAL CONSTRAINT/);
});

test('strict-knowledge mode with kb_search: search first, never refuse because the auto-injected section is missing', async () => {
    // With kb_search in the stack the "KNOWLEDGE BASE RESULTS" section is never
    // built (contextEnrichment skips the auto-search), so the rule may not hang on it.
    const kbSearch = { type: 'function', function: { name: 'kb_search', description: 'search', parameters: {} } };
    const { stable } = await build({ isStrictKnowledge: true, tools: [kbSearch] });
    const preamble = stable.slice(0, stable.indexOf('You are Bee Flow'));
    assert.match(preamble, /kb_search/);
    assert.match(preamble, /Never refuse before you have searched/);
    assert.ok(!/If no "KNOWLEDGE BASE RESULTS" section exists/.test(preamble), 'no refusal on a section this agent never gets');

    const { stable: withoutTool } = await build({ isStrictKnowledge: true });
    assert.ok(!withoutTool.slice(0, withoutTool.indexOf('You are Bee Flow')).includes('kb_search'), 'no tool named that the agent lacks');
});

test('a hand-off promised in the stored prompt gets a note when this run does not offer the action', async () => {
    const agent = { system_prompt: 'You are Bee Flow.\n\nWhen you cannot answer a question yourself, hand it over with the "automation_auto_1" action instead of guessing. Tell the user you are handing it over.' };
    const handoff = { type: 'function', function: { name: 'automation_auto_1', description: 'hand over', parameters: {} } };

    const withheld = await build({ agent, tools: [] });
    assert.match(withheld.stable, /the "automation_auto_1" hand-off action is not available/);
    assert.match(withheld.stable, /Do not say that you have handed the question over/);

    const offered = await build({ agent, tools: [handoff] });
    assert.ok(!offered.stable.includes('hand-off action is not available'), 'no note when the action is there');

    const plain = await build();
    assert.ok(!plain.stable.includes('hand-off action is not available'), 'no note for an agent without a hand-off');
});

test('agent chat carries the reply-language rule in the cached half, whatever the agent prompt says (BFSF-387)', async () => {
    const { stable } = await build({ memoryContext: '[MEMORY]\n- language: Dutch' });
    assert.match(stable, /## Reply language/);
    assert.match(stable, /Active Memory never overrides the language of the user's latest message/);
});

test('an agent with its own prompt gets the card and form rules in the cached half when the tools are offered', async () => {
    const { SURFACE_GUIDANCE, ASK_ONLY_GUIDANCE } = require('../conversation/surfaceGuidance.mts');
    const { WIDGET_TOOL_NAMES } = require('../conversation/a2uiWidgets.mts');
    const tools = ['web_search', 'ask_user', 'show_ui', ...WIDGET_TOOL_NAMES].map(toolNamed);
    const turn1 = await build({ tools, memoryContext: '[MEMORY]\nUser prefers Dutch.' });
    const turn2 = await build({ tools, memoryContext: '[MEMORY]\nUser is based in Utrecht.' });
    assert.ok(turn1.stable.includes(SURFACE_GUIDANCE), 'the block is in the stable half');
    assert.ok(turn1.stable.indexOf('## Reply language') < turn1.stable.indexOf('## Cards, charts and forms'), 'after the language rule');
    assert.ok(!turn1.volatile.includes('## Cards, charts and forms'), 'never in the volatile half');
    assert.strictEqual(systemPrefixFingerprint(turn1.stable), systemPrefixFingerprint(turn2.stable));

    const askOnly = await build({ tools: ['web_search', 'ask_user'].map(toolNamed) });
    assert.ok(askOnly.stable.includes(ASK_ONLY_GUIDANCE));
    assert.ok(!askOnly.stable.includes('## Cards, charts and forms'));
});

test('a run without the tools (unattended, or a client that draws no cards) gets no card or form rules', async () => {
    for (const tools of [[], ['web_search', 'kb_search'].map(toolNamed)]) {
        const { stable, volatile } = await build({ tools });
        assert.doesNotMatch(stable + volatile, /## Cards, charts and forms|## Asking the user|ask_user|show_ui/);
    }
});

test('an open side-panel document is injected read-only, as plain text, in the volatile half', async () => {
    const { stable, volatile } = await build({ messageMetadata: { timezone: 'UTC', sidePanelDocument: { id: 'doc1', name: 'client hint' } } });
    assert.match(volatile, /\[DOCUMENT OPEN: Offerte\]/);
    assert.match(volatile, /Titel\nInhoud hier/);
    assert.ok(!volatile.includes('<h1>'));
    assert.ok(!stable.includes('DOCUMENT OPEN'), 'never in the cached half');
});

test('no document block without sidePanelDocument, for an unreadable one, or a malformed one', async () => {
    for (const meta of [{}, { sidePanelDocument: { id: 'nope' } }, { sidePanelDocument: { id: 7 } }, { sidePanelDocument: 'doc1' }]) {
        const { stable, volatile } = await build({ messageMetadata: { timezone: 'UTC', ...meta } });
        assert.ok(!stable.includes('DOCUMENT OPEN') && !volatile.includes('DOCUMENT OPEN'), JSON.stringify(meta));
    }
    const other = await build({ userId: 'u2', messageMetadata: { timezone: 'UTC', sidePanelDocument: { id: 'doc1' } } });
    assert.ok(!other.volatile.includes('DOCUMENT OPEN'), 'another user cannot read it');
});

test('a Cowork run notes the static skills the prompt carried, never the dynamic ones', async () => {
    const { createRunActivity } = require('../cowork/runActivity.mts');
    skillAnswer = { systemPromptAddendum: '\n\n[ACTIVE SKILLS]\n### SKILL', staticCount: 1, dynamicSkillIds: ['d1'], tools: [] };
    try {
        const coworkRun = createRunActivity();
        await build({ agent: { ...AGENT, config: { attachedSkillIds: ['s1', 'd1'] } }, messageMetadata: { timezone: 'UTC', coworkRun } });
        assert.deepStrictEqual([...coworkRun.staticSkills], ['s1']);
        assert.deepStrictEqual([...coworkRun.activatedSkills], []);
    } finally {
        skillAnswer = NO_SKILLS;
    }
});
