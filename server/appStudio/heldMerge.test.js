'use strict';
/**
 * Folding a builder's new save into their change that waits for the owner (./heldMerge.mts): what
 * either side did stays, what both did takes the newer save, a keyed list merges entry by entry.
 * Run: cd server && node --test appStudio/heldMerge.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { foldHeldChange } = require('./heldMerge.mts');

const field = (id, key, type = 'text') => ({ id, key, type });
const table = (...fields) => ({ id: 'tbl_1', name: 'Tickets', fields });

test('a type change that waits and a field removed later are both in the fold', () => {
    const base = table(field('f1', 'details'), field('f2', 'priority'), field('f3', 'subject'));
    const waiting = table(field('f1', 'details', 'number'), field('f2', 'priority'), field('f3', 'subject'));
    const incoming = table(field('f1', 'details'), field('f3', 'subject'));
    assert.deepEqual(foldHeldChange(base, waiting, incoming), table(field('f1', 'details', 'number'), field('f3', 'subject')));
});

test('a field added on either side stays; what both changed takes the newer save', () => {
    const base = { ...table(field('f1', 'a')), name: 'Tickets' };
    const waiting = { ...table(field('f1', 'a'), field('f2', 'b')), name: 'Issues' };
    const incoming = { ...table(field('f1', 'a'), field('f3', 'c')), name: 'Requests' };
    assert.deepEqual(foldHeldChange(base, waiting, incoming), { ...table(field('f1', 'a'), field('f3', 'c'), field('f2', 'b')), name: 'Requests' });
});

test('a part not stored yet merges key by key', () => {
    assert.deepEqual(foldHeldChange(null, { automationId: 'a1', name: 'Send' }, { name: 'Send now' }), { automationId: 'a1', name: 'Send now' });
});

test('a removal on either side is never folded: a waiting removal is not undone by an edit, an edit not swallowed by a removal', () => {
    const stored = table(field('f1', 'a'));
    assert.equal(foldHeldChange(stored, null, table(field('f1', 'a', 'number'))), undefined);
    assert.equal(foldHeldChange(stored, table(field('f1', 'a', 'number')), null), undefined);
});

test('a list of plain values both sides changed keeps what either added; one that cannot keep both is not folded', () => {
    const select = (options) => ({ id: 'f1', key: 'state', type: 'select', options });
    assert.deepEqual(foldHeldChange(select(['a', 'b']), select(['a', 'b', 'c']), select(['a', 'b', 'd'])), select(['a', 'b', 'd', 'c']));
    assert.deepEqual(foldHeldChange(select(['a', 'b']), select(['a']), select(['a', 'b', 'd'])), select(['a', 'd']));
    // Steps without an id, both changed: which is which cannot be told, so both changes stay.
    assert.equal(foldHeldChange({ steps: [] }, { steps: [{ code: 'x' }] }, { steps: [{ code: 'y' }] }), undefined);
});
