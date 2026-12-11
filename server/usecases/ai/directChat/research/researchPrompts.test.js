/**
 * The prompts and tool definitions of an Investigate run (./researchPrompts.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test usecases/ai/directChat/research/researchPrompts.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const p = require('./researchPrompts.mts');

test('the plan tool: the step depth, the plan complexity, the sources offered', () => {
    const def = p.planToolDef({ maxSteps: 4, clarifyAllowed: true, sources: ['web', 'internal'] });
    const { properties, required } = def.function.parameters;
    assert.ok(required.includes('complexity'));
    assert.deepEqual(properties.complexity.enum, ['simple', 'normal', 'complex']);
    assert.equal(properties.steps.maxItems, 4);
    assert.deepEqual(properties.steps.items.required, ['question', 'lookFor', 'sources', 'depth']);
    assert.deepEqual(properties.steps.items.properties.sources.items.enum, ['web', 'internal']);
    assert.deepEqual(properties.steps.items.properties.depth.enum, ['lookup', 'analysis']);
    assert.equal(p.planToolDef({ maxSteps: 0, clarifyAllowed: false, sources: ['web'] }).function.parameters.properties.steps.maxItems, undefined);
});

test('the planner prompt carries the rules it is given', () => {
    const text = p.plannerPrompt({ today: '2026-12-10', timezone: 'Europe/Amsterdam', clarifyAllowed: false, maxSteps: 5, context: 'CTX', previousNotes: '', sources: 'web: agent_search' });
    assert.match(text, /Today is 2026-12-10\. The person's time zone is Europe\/Amsterdam\./);
    assert.ok(text.includes(p.NO_CLARIFY_RULE));
    assert.match(text, /<previous_notes>\nnone\n<\/previous_notes>/);
    assert.match(text, /"depth": "lookup"/);
});

test('the review tool lets follow-ups carry a depth; conflicts at most 6', () => {
    const def = p.reviewToolDef({ maxFollowUps: 2, sources: ['web'] });
    const { properties } = def.function.parameters;
    assert.equal(properties.followUps.maxItems, 2);
    assert.ok(properties.followUps.items.required.includes('depth'));
    assert.equal(properties.conflicts.maxItems, 6);
});

test('the closing note per reason; the call-cap refusal names the cap', () => {
    for (const why of ['rounds', 'time', 'tokens', 'empty']) assert.ok(p.closingNote(why).length > 20, why);
    assert.match(p.CALL_CAP_REFUSAL(4), /4/);
});

test('the writer block: a stop says so, quotes in questions cannot break the tags', () => {
    const text = p.writerBlock({
        today: 'today', title: 'T', limitsHit: ['time'], conflicts: [],
        steps: [{ question: 'Say "hi"?', findings: '', done: false }], sources: [],
    });
    assert.match(text, /stopped early \(the time limit was reached\)/);
    assert.match(text, /<notes step="1" question="Say 'hi'\?" status="failed">\nNo notes: this step did not finish\./);
    assert.match(text, /Sources \(0; pages that were read come first\):/);
});

test('clarify note: the form card, or the questions as text', () => {
    const form = { fields: [{ label: 'Which year?', options: ['2025', { label: '2026' }] }, { label: 'Your company?' }] };
    assert.match(p.clarifyNote(form, true), /The form is shown to the user/);
    const text = p.clarifyNote(form, false);
    assert.match(text, /1\. Which year\? \(2025 \/ 2026\)\n2\. Your company\?/);
});
