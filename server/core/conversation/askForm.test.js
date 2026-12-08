// @typecheck
/**
 * ask_user (./askForm.mts): the card the model asks for, as the chat draws it; what the model reads back; the
 * answers a client sends with the next message.
 *
 * Run: cd server && node --test core/conversation/askForm.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const {
    ASK_FORM_TOOL_NAME, normalizeAskForm, executeAskForm, askFormOf, askFormModelCopy, askFormFallbackText,
    addAskFormTool, sanitizeFormAnswers, ASK_FORM_LIMITS, askFormToolDef,
} = require('./askForm.mts');

const fixedId = () => 'f_test';

test('a form keeps every field type with the extras that belong to it', () => {
    const out = normalizeAskForm({
        title: '  Your   trip ',
        submitLabel: 'Plan it',
        fields: [
            { id: 'Where To', type: 'choice', label: 'Where to?', options: ['Rome', 'rome', 'Paris', ''], default: 'Paris' },
            { id: 'when', type: 'date', label: 'Leaving on', default: '2026-12-20' },
            { id: 'people', type: 'number', label: 'How many people?', min: 1, max: 9, step: 1, unit: 'people', default: '2' },
            { id: 'pet', type: 'yes-no', label: 'Bringing a pet?', yesLabel: 'Yes, the dog comes', noLabel: 'No pets', default: 'nee' },
            { id: 'extras', type: 'multi_choice', label: 'Extras', options: ['Breakfast', 'Parking'], default: ['Parking', 'Spa'] },
            { id: 'note', type: 'long_text', label: 'Anything else?', required: false, placeholder: 'e.g. a quiet room' },
        ],
    }, fixedId);
    assert.ok('form' in out);
    const { form } = out;
    assert.equal(form.id, 'f_test');
    assert.equal(form.title, 'Your trip');
    assert.equal(form.submitLabel, 'Plan it');
    const [where, when, people, pet, extras, note] = form.fields;
    assert.deepEqual(where, { id: 'where_to', type: 'choice', label: 'Where to?', required: true, options: ['Rome', 'Paris'], default: 'Paris' });
    assert.equal(when.default, '2026-12-20');
    assert.deepEqual([people.min, people.max, people.step, people.unit, people.default], [1, 9, 1, 'people', 2]);
    assert.deepEqual([pet.type, pet.yesLabel, pet.noLabel, pet.default], ['yes_no', 'Yes, the dog comes', 'No pets', false]);
    assert.deepEqual(extras.default, ['Parking'], 'a guess that is not an option is dropped');
    assert.deepEqual([note.required, note.placeholder], [false, 'e.g. a quiet room']);
});

test('a guess that does not fit its field is dropped, the field stays', () => {
    const { form } = /** @type {{ form: any }} */ (normalizeAskForm({ fields: [
        { id: 'a', type: 'choice', label: 'A', options: ['x', 'y'], default: 'z' },
        { id: 'b', type: 'number', label: 'B', min: 1, max: 5, default: 9 },
        { id: 'c', type: 'date', label: 'C', default: '20-12-2026' },
    ] }, fixedId));
    assert.equal(form.fields.length, 3);
    assert.ok(form.fields.every((/** @type {{ default?: unknown }} */ f) => f.default === undefined));
});

test('unusable fields are left out, ids stay unique, and the counts are bounded', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: 'same', type: 'text', label: `Q${i}` }));
    const { form } = /** @type {{ form: any }} */ (normalizeAskForm({ fields: [
        { id: 'x', type: 'choice', label: 'No options', options: [] },
        { id: 'y', type: 'colour', label: 'Unknown type' },
        { id: 'z', type: 'text' },
        ...many,
    ] }, fixedId));
    assert.equal(form.fields.length, ASK_FORM_LIMITS.fields);
    assert.deepEqual(form.fields.slice(0, 3).map((/** @type {{ id: string }} */ f) => f.id), ['same', 'same_2', 'same_3']);
});

test('nothing usable: the model is told what a field needs', () => {
    const out = normalizeAskForm({ fields: [{ type: 'choice', label: 'Pick', options: [] }] });
    assert.ok('error' in out);
    assert.match(out.error, /at least one field/);
    assert.ok('error' in normalizeAskForm(null));
});

test('the tool result carries the form for the UI and only a note for the model', () => {
    const result = executeAskForm(ASK_FORM_TOOL_NAME, { title: 'Contact', fields: [{ id: 'name', type: 'text', label: 'Your name', default: 'Jan Jansen' }] });
    const form = askFormOf(result);
    assert.ok(form);
    assert.equal(form.fields[0].default, 'Jan Jansen');
    const copy = JSON.stringify(askFormModelCopy(result));
    assert.doesNotMatch(copy, /Jan Jansen/, 'the restored value never goes back to the model');
    assert.match(copy, /shown/);
    assert.equal(askFormOf({ ok: true }), null);
    assert.deepEqual(askFormModelCopy({ ok: true }), { ok: true });
    const empty = normalizeAskForm({});
    assert.ok('error' in empty);
    assert.deepEqual(executeAskForm(ASK_FORM_TOOL_NAME, {}), { error: empty.error });
});

test('the fallback line is the title, else the first question', () => {
    assert.equal(askFormFallbackText({ id: 'f', title: 'Trip', fields: [] }), 'Trip');
    assert.equal(askFormFallbackText({ id: 'f', fields: [{ id: 'a', type: 'text', label: 'Your name', required: true }] }), 'Your name');
});

test('the tool is offered once, and only when the client draws it', () => {
    /** @type {Array<{ function?: { name?: unknown } }>} */
    const tools = [];
    addAskFormTool(tools, false);
    assert.equal(tools.length, 0);
    addAskFormTool(tools, true);
    addAskFormTool(tools, true);
    assert.equal(tools.length, 1);
    assert.equal(tools[0].function?.name, ASK_FORM_TOOL_NAME);
});

test('ask_user is for what blocks the answer, not for an optional offer', () => {
    const { description } = askFormToolDef().function;
    assert.match(description, /when you cannot go on without their answer/);
    assert.match(description, /the confirmation of an action that sends, pays, books or deletes/);
    assert.match(description, /not for an optional offer at the end of an answer/);
    assert.match(description, /assume it and say so/);
    assert.doesNotMatch(description, /EVERY|Do not end your answer with a question in plain text/);
    assert.match(description, /ONE call \(at most 8 fields\)/, 'the rest of the description stays');
    assert.match(description, /After calling it you stop/);
});

test('answers are bounded and shaped for the stored message', () => {
    const out = sanitizeFormAnswers({
        formId: 'f_1', title: 'Trip',
        answers: [
            { id: 'when', label: 'Leaving on', type: 'date', display: '20 December 2026' },
            { id: 'note', label: 'Anything else?', type: 'long_text', display: '' },
            { label: 'Weird', type: 'html', display: 'x', extra: '<script>' },
            'nope',
        ],
    });
    assert.deepEqual(out, {
        formId: 'f_1', title: 'Trip',
        answers: [
            { id: 'when', label: 'Leaving on', type: 'date', display: '20 December 2026' },
            { id: 'note', label: 'Anything else?', type: 'long_text', display: '', skipped: true },
            { id: 'field_3', label: 'Weird', type: 'text', display: 'x' },
        ],
    });
    assert.equal(sanitizeFormAnswers({ formId: '', answers: [] }), null);
    assert.equal(sanitizeFormAnswers({ formId: 'f', answers: [{ display: 'no label' }] }), null);
    assert.equal(sanitizeFormAnswers('x'), null);
});

test('times, suggestions to click and an answer of the person\'s own', () => {
    const out = normalizeAskForm({
        fields: [
            { id: 'from', type: 'time', label: 'From', options: ['18:00', '9.30', '25:00', '19u'], default: '20' },
            { id: 'people', type: 'number', label: 'People', min: 1, max: 10, options: [4, '6', 12, 'many'], default: 7 },
            { id: 'room', type: 'choice', label: 'Room', options: ['Small', 'Large'], allowOther: true, default: 'The attic' },
            { id: 'fixed', type: 'choice', label: 'Fixed', options: ['A', 'B'], default: 'C' },
        ],
    }, () => 'f');
    assert.ok('form' in out);
    const [from, people, room, fixed] = out.form.fields;
    assert.deepEqual(from.options, ['18:00', '09:30', '19:00']);
    assert.equal(from.default, '20:00');
    assert.deepEqual(people.options, ['4', '6'], 'only suggestions that are numbers within min and max');
    assert.equal(people.default, 7);
    assert.equal(room.allowOther, true);
    assert.equal(room.default, 'The attic', 'an own answer is a fine guess where the choice allows one');
    assert.equal(fixed.allowOther, undefined);
    assert.equal(fixed.default, undefined);
});
