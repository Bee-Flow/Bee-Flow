'use strict';

/**
 * What an action without a name does (goLive/actionWords.mts), and how the check before publication
 * names such an action, a trigger and a web hook address without a name (names.mts, removedNames.mts).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/actionWords.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { describeAction, describedActions } = require('./actionWords.mts');
const { actionValue, mergeBooks, nameBook, triggerValue } = require('./names.mts');
const { removedNames, removedSaid, namesOf } = require('./removedNames.mts');
const { englishOf } = require('./say.mts');

const addRow = { kind: 'create_record', tableId: 'orders' };
const mail = { kind: 'send_email', to: 'x' };

const def = (actions, extra = {}) => ({ screens: [], actions, ...extra });

test('an action without a name reads as what it does, in the editor words', () => {
    assert.equal(englishOf(describeAction({ kind: 'sequence', steps: [addRow] })), 'A flow of 1 step (Add a row)');
    assert.equal(englishOf(describeAction({ kind: 'sequence', steps: [addRow, mail] })), 'A flow of 2 steps (Add a row, Send an e-mail)');
    assert.equal(describeAction({ kind: 'something_new' }), null);
});

test('two unnamed actions that read the same are numbered, so the check tells them apart', () => {
    const d = def({ a1: { kind: 'sequence', steps: [addRow] }, a2: { kind: 'sequence', steps: [addRow] }, a3: { kind: 'sequence', steps: [mail] } });
    const words = describedActions(d, {});
    assert.equal(englishOf(words.a1), 'A flow of 1 step (Add a row)');
    assert.equal(englishOf(words.a2), 'A flow of 1 step (Add a row) (2)');
    assert.notEqual(englishOf(words.a1), englishOf(words.a3));
});

test('the check line names an unnamed action by what it does, not "an action without a name"', () => {
    const book = nameBook(def({ a1: { kind: 'sequence', steps: [addRow] }, a2: { kind: 'sequence', steps: [mail] } }), {});
    assert.match(englishOf(actionValue('a1', book)), /A flow of 1 step \(Add a row\)/);
    assert.notEqual(englishOf(actionValue('a1', book)), englishOf(actionValue('a2', book)));
});

test('a named action keeps its name; the description never takes it', () => {
    const book = nameBook(def({ a1: { kind: 'sequence', name: 'Intake', steps: [addRow] } }), {});
    assert.match(englishOf(actionValue('a1', book)), /Intake/);
});

test('a trigger and a removed web hook address without a name read by the action they start', () => {
    const before = def({ a1: { kind: 'sequence', name: 'Intake', steps: [addRow] } }, { triggers: [{ id: 'wh_9f2', kind: 'webhook', actionId: 'a1', auth: 'hmac' }] });
    const after = def({ a1: { kind: 'sequence', name: 'Intake', steps: [addRow] } });
    const book = mergeBooks(nameBook(before, {}), nameBook(after, {}));
    assert.match(englishOf(triggerValue('wh_9f2', book)), /Intake/);
    const [gone] = removedNames(namesOf(before, {}), namesOf(after, {}));
    assert.equal(gone.kind, 'webhook');
    const text = removedSaid(gone, book).text;
    assert.match(text, /Intake/);
    assert.doesNotMatch(text, /wh_9f2/);
});
