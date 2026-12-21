'use strict';
/**
 * What a turn leaves in the saved conversation (turnRecord.mts): the reply with its rounds as
 * paragraphs, the step rows and what the turn changed, so a reload shows the same chat as the live
 * turn did. Before, the snapshot kept only the text, glued round to round.
 *
 * Run: cd server && node --test usecases/ai/appStudioBuilder/turnRecord.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recordStep, joinReply, turnChanges, assistantEntry, MAX_STEPS, MAX_STEP_BYTES } = require('./turnRecord.mts');
const { toolCallEvent } = require('./toolCallEvents');

const def = (children) => ({ screens: [{ id: 'scr_1', name: 'Pipeline', sections: [{ id: 'sec_1', children }] }], actions: { act_1: { kind: 'sequence', steps: [] } } });

test('the rounds of one reply become paragraphs; text that already breaks stays as it is', () => {
    assert.equal(joinReply(['I will add the component code.', 'The build is green.']), 'I will add the component code.\n\nThe build is green.');
    assert.equal(joinReply(['One. ', 'Two.', '', '\nThree.']), 'One. Two.\nThree.');
    assert.equal(joinReply([]), '');
});

test('a step keeps what its row shows and never the result; the list is bounded', () => {
    const turn = {};
    const event = toolCallEvent('app_add_components', { components: [{ type: 'heading' }] }, { added: [{ id: 'cmp_1', type: 'heading', label: 'Deals' }] }, true, null);
    recordStep(turn, event);
    assert.equal(turn.steps.length, 1);
    const [step] = turn.steps;
    assert.equal(step.name, 'app_add_components');
    assert.equal(step.ok, true);
    assert.equal(typeof step.summary, 'string');
    assert.equal('result' in step, false, 'the call result is not kept');
    for (let i = 0; i < MAX_STEPS + 5; i += 1) recordStep(turn, { name: 'app_query_data', ok: true, summary: '5 row(s)' });
    assert.equal(turn.steps.length, MAX_STEPS);
});

test('what a turn added and changed is read by id, shallow: a section is not changed because a child was', () => {
    const before = def([{ id: 'cmp_a', type: 'heading', props: { text: 'Old' } }]);
    const after = def([{ id: 'cmp_a', type: 'heading', props: { text: 'New' } }, { id: 'cmp_b', type: 'chart', props: {} }]);
    assert.deepEqual(turnChanges(JSON.stringify(before), after), { added: ['cmp_b'], changed: ['cmp_a'] });
    assert.deepEqual(turnChanges('not json', def([])), { added: ['scr_1', 'sec_1', 'act_1'], changed: [] });
});

test('a turn that ran steps but wrote no text keeps its steps for a reload, and the model reads it back as a line naming them, never as an empty reply', () => {
    const turn = {};
    recordStep(turn, { name: 'app_add_screen', ok: true, summary: 'Added a screen' });
    const start = { startJson: JSON.stringify(def([])) };
    const entry = assistantEntry([], turn, start, def([{ id: 'cmp_c', type: 'stat' }]));
    assert.deepEqual([entry.content, entry.toolCalls.map((s) => s.name), entry.changes.added], ['', ['app_add_screen'], ['cmp_c']]);
    const { sanitizeHistory } = require('./turnLoop');
    assert.deepEqual(sanitizeHistory([{ role: 'user', content: 'Add a screen' }, entry]), [{ role: 'user', content: 'Add a screen' }, { role: 'assistant', content: '(No reply text this turn; it ran: app_add_screen.)' }]);
    assert.equal(assistantEntry([], {}, start, def([])), null, 'no text, no step, no change: no line');
});

test('the assistant line carries the reply, its steps and its changes', () => {
    const turn = {};
    recordStep(turn, { name: 'app_set_calendar', ok: true, summary: 'Set the calendar' });
    const start = { startJson: JSON.stringify(def([])) };
    const entry = assistantEntry(['Done.', 'Anything else?'], turn, start, def([{ id: 'cmp_c', type: 'stat' }]));
    assert.equal(entry.role, 'assistant');
    assert.equal(entry.content, 'Done.\n\nAnything else?');
    assert.deepEqual(entry.toolCalls.map((s) => s.name), ['app_set_calendar']);
    assert.deepEqual(entry.changes, { added: ['cmp_c'], changed: [] });
    assert.equal('changes' in assistantEntry(['Nothing to do.'], {}, start, def([])), false, 'no change, no card');
});

test('the steps of one long turn stay within their byte budget, so they cannot push the conversation out of the snapshot', () => {
    const turn = {};
    const args = JSON.stringify({ text: 'x'.repeat(380) });
    for (let i = 0; i < MAX_STEPS; i += 1) recordStep(turn, { name: 'app_update_component', ok: true, summary: `Changed component ${i} `.padEnd(190, '.'), arguments: args });
    const entry = assistantEntry(['Done.'], turn, null, def([]));
    assert.ok(JSON.stringify(entry.toolCalls).length <= MAX_STEP_BYTES);
    assert.equal(entry.toolCalls.some((s) => 'arguments' in s), false, 'the arguments go first');
    assert.match(entry.toolCalls.at(-1).summary, /^Changed component 59 /, 'the latest steps stay');
});

test('changing only the menu or its order stays visible in the conversation after reopening', () => {
    const first = { id: 'scr_a', name: 'A' };
    const second = { id: 'scr_b', name: 'B' };
    const start = { startJson: JSON.stringify({ screens: [first, second] }) };
    const nav = { appearance: { showSearch: true } };
    const result = after => assistantEntry([], {}, start, after)?.changes;
    assert.deepEqual(result({ screens: [first, second], nav }), { added: [], changed: [], menu: 'menu' });
    assert.deepEqual(result({ screens: [second, first] }), { added: [], changed: [], menu: 'order' });
    assert.deepEqual(result({ screens: [second, first], nav }), { added: [], changed: [], menu: 'both' });
    assert.deepEqual(result({ screens: [second, { id: 'scr_c' }] }), { added: ['scr_c'], changed: [], areas: ['screens'] });
});

test('a menu change read back through JSONB does not list unchanged screens, components or actions', () => {
    const before = def([{ id: 'cmp_a', type: 'heading', props: { text: 'Title', size: 12 } }]);
    const sorted = JSON.parse(JSON.stringify(before, (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).reverse()) : value));
    sorted.nav = { appearance: { showSearch: true } };
    assert.deepEqual(turnChanges(JSON.stringify(before), sorted), { added: [], changed: [], menu: 'menu' });
});

test('a change to a shared part remains visible even when the screen ids and placements stayed the same', () => {
    const before = { ...def([]), code: { tree: 'source-1', bundle: 'first' } };
    const start = { startJson: JSON.stringify(before) };
    const changed = assistantEntry([], {}, start, { ...before, code: { tree: 'source-2', bundle: 'second' } });
    assert.deepEqual(changed.changes, { added: [], changed: [], areas: ['parts'] });
    assert.equal(assistantEntry([], {}, start, { ...before, code: { tree: 'source-1', bundle: 'rebuilt' } }), null);
    const settings = { ...before, variables: [{ name: 'internal' }], codeComponents: { PrivateName: {} }, theme: { primary: '#204060' } };
    assert.deepEqual(assistantEntry([], {}, start, settings).changes, { added: [], changed: [], areas: ['parts', 'appearance', 'values'] });
});

test('layout moves and removals are recapped without saving any removed content', () => {
    const a = { id: 'one' }, b = { id: 'two' };
    const start = JSON.stringify(def([a, b]));
    assert.deepEqual(turnChanges(start, def([b, a])), { added: [], changed: [], areas: ['layout'] });
    assert.deepEqual(turnChanges(start, { ...def([a]), actions: {} }), { added: [], changed: [], areas: ['layout', 'actions'] });
});
