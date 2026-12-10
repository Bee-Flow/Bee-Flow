/**
 * The writer's side of an Investigate run (./researchWriter.mts): the RESULTS block, the tools, the answer and clarify
 * modes, the writer's model and the close of the run.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchWriter.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const writer = require('./researchWriter.mts');
const { fakeTurn, startRun, roleModel, tool, eventNames } = require('../../../../testUtils/researchTurn.testkit');
const { toolName } = require('./researchTools.mts');
const snap = require('./researchSnapshot.mts');

const PLAN = {
    mode: 'research', reason: '', title: 'VAT rates', context: '', language: 'Dutch', complexity: 'normal', clarify: null,
    steps: [
        { id: 's1', round: 1, question: 'Rate?', lookFor: 'x', sources: ['web'], depth: 'lookup' },
        { id: 's2', round: 1, question: 'Exceptions?', lookFor: 'x', sources: ['web'], depth: 'lookup' },
    ],
};
const RESULTS = [
    { stepId: 's1', status: 'done', findings: 'The rate is 21% (https://www.belastingdienst.nl/btw).', error: null, toolCount: 2, durationMs: 1 },
    { stepId: 's2', status: 'failed', findings: '', error: 'empty', toolCount: 0, durationMs: 1 },
];
const FORM = { id: 'f', fields: [{ id: 'y', type: 'choice', label: 'Which year?', options: ['2025', '2026'], required: true }] };

test('the RESULTS block goes on the volatile block, which the loop\'s guard captures later; no internet tools, no questions card', () => {
    const turn = fakeTurn({ directChatTools: ['agent_search', 'read_url', 'browse_web', 'kb_search', 'ask_user', 'show_ui', 'create_word_document'].map(tool) });
    const run = startRun(turn);
    snap.setPlan(run, PLAN);
    RESULTS.forEach((r) => snap.stepFinished(run, r));
    const volatile = turn.volatileMessage;
    writer.prepareWriter(turn, run, PLAN, RESULTS, { complete: true, followUps: [], conflicts: ['A says 9%, B says 21%'] });
    assert.equal(turn.volatileMessage, volatile, 'the same object the guard will capture');
    assert.ok(volatile.content.startsWith('Now: today\n\nINVESTIGATION RESULTS'));
    assert.match(volatile.content, /<notes step="1" question="Rate\?">\nThe rate is 21%/);
    assert.match(volatile.content, /<notes step="2" question="Exceptions\?" status="failed">/);
    assert.match(volatile.content, /<conflicts>\n- A says 9%, B says 21%/);
    assert.match(volatile.content, /1\. belastingdienst\.nl \| belastingdienst\.nl \| https:\/\/www\.belastingdienst\.nl\/btw/);
    assert.deepEqual(turn.directChatTools.map(toolName), ['kb_search', 'show_ui', 'create_word_document']);
    run.release();
});

test('answer mode: the earlier notes; no sources: the no-sources note; the tools stay', () => {
    const history = [{ role: 'assistant', swarm: { version: 2, steps: [{ question: 'Old?', findings: 'earlier notes' }] } }];
    const turn = fakeTurn({ resolvedHistory: history });
    const run = startRun(turn);
    const before = turn.directChatTools.length;
    writer.prepareAnswerMode(turn, run, { reason: 'follow-up' });
    assert.match(turn.volatileMessage.content, /INVESTIGATE: NO NEW RESEARCH[\s\S]*earlier notes/);
    assert.equal(turn.directChatTools.length, before);
    const bare = fakeTurn();
    writer.prepareAnswerMode(bare, startRun(bare), { reason: 'no_sources' });
    assert.match(bare.volatileMessage.content, /INVESTIGATE: NOTHING TO SEARCH WITH/);
    run.release();
    bare.research.release();
});

test('clarify with the card: askForm set, ask_form sent, no tools', () => {
    const turn = fakeTurn({ askFormUi: true });
    const run = startRun(turn);
    writer.prepareClarify(turn, run, { clarify: FORM });
    assert.equal(turn.askForm, FORM);
    assert.deepEqual(turn.events.filter((e) => e.event === 'ask_form').map((e) => e.data.form.id), ['f']);
    assert.deepEqual(turn.directChatTools, []);
    assert.match(turn.volatileMessage.content, /QUESTIONS FIRST/);
    run.release();
});

test('clarify without the card: the questions as text, nothing sent', () => {
    const turn = fakeTurn({ askFormUi: false });
    const run = startRun(turn);
    writer.prepareClarify(turn, run, { clarify: FORM });
    assert.equal(turn.askForm, FORM);
    assert.deepEqual(eventNames(turn), []);
    assert.match(turn.volatileMessage.content, /1\. Which year\? \(2025 \/ 2026\)/);
    run.release();
});

test('the writer\'s model goes on the turn with its tier\'s options; the response chain is dropped', async () => {
    const turn = fakeTurn();
    turn.tiers.thinking = { modelId: 'm-thinking', maxTokens: 20000, temperature: 0.4, reasoningEffort: 'high' };
    const adapter = { name: 'thinking-adapter' };
    const run = startRun(turn, {}, { thinking: roleModel('thinking', 'm-thinking', adapter) });
    const model = await writer.useWriterModel(turn, run, { mode: 'research', complexity: 'normal' });
    assert.equal(model.modelId, 'm-thinking');
    assert.equal(turn.modelId, 'm-thinking');
    assert.equal(turn.adapter, adapter);
    assert.equal(turn.chatOptions.maxTokens, 20000);
    assert.equal(turn.chatOptions.temperature, 0.4);
    assert.equal(turn.chatOptions.reasoningEffort, 'high');
    assert.equal(turn.chatOptions.previousResponseId, undefined);
    assert.equal(turn.lastResponseId, null);
    assert.deepEqual(run.writer, { tier: 'thinking', modelId: 'm-thinking' });
    assert.deepEqual(run.snapshot.models.writer, { tier: 'thinking', modelId: 'm-thinking' });
    assert.deepEqual(turn.events.find((e) => e.event === 'model_selected').data, { tier: 'swarm', modelId: 'm-thinking', fromAuto: false });
    run.release();
});

test('the writer keeps the composer\'s effort choice, as a normal chat on its tier does', async () => {
    const turn = fakeTurn({ requestReasoningEffort: 'low' });
    turn.tiers.thinking = { modelId: 'm-thinking', reasoningEffort: 'high' };
    const run = startRun(turn, {}, { thinking: roleModel('thinking', 'm-thinking', {}) });
    await writer.useWriterModel(turn, run, { mode: 'research', complexity: 'normal' });
    assert.equal(turn.chatOptions.reasoningEffort, 'low');
    run.release();
});

test('finishResearch: the citations, the write phase done and swarm_completed before it returns', () => {
    const turn = fakeTurn({ webSearches: [{ sources: [{ url: 'https://card.nl/a', title: 'A' }] }] });
    const run = startRun(turn);
    run.snapshot.mode = 'research';
    run.seenUrls.add('https://www.belastingdienst.nl/btw');
    turn.fullContent = 'Rate 21% ([Belastingdienst](https://www.belastingdienst.nl/btw/)), see [A](https://card.nl/a) and [X](https://made.up/x).';
    writer.finishResearch(turn);
    assert.deepEqual(run.snapshot.citations, { links: 3, matched: 2, unmatched: ['https://made.up/x'] });
    assert.equal(run.snapshot.state, 'done');
    assert.equal(run.snapshot.phases.find((p) => p.id === 'write').status, 'done');
    assert.deepEqual(eventNames(turn).slice(-2), ['swarm_phase_completed', 'swarm_completed']);
    writer.finishResearch(turn);
    assert.equal(eventNames(turn).filter((e) => e === 'swarm_completed').length, 1, 'only once');
    run.release();
});
