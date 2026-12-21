'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { editProjectText } = require('./projectEdits.mts');

const line = (startLine, endLine, replace) => ({ startLine, endLine, replace });
const update = edits => editProjectText('A\nB\nC\nD\nE', edits, 'view.tsx', 7);
test('all changes target the lines the assistant actually saw, irrespective of order or inserted rows', () => {
    assert.equal(update([line(4, 3, 'Before'), line(1, 2, 'new\nlines\nhere'), line(5, 5, '')]), 'new\nlines\nhere\nC\nBefore\nD');
    assert.equal(update([line(6, 5, 'After')]), 'A\nB\nC\nD\nE\nAfter');
    assert.equal(update([line(1, 0, 'First\n')]), 'First\nA\nB\nC\nD\nE');
    assert.equal(update([line(1, 5, '')]), '');
    assert.equal(editProjectText('A\r\nB\r\n', [line(2, 2, 'one\ntwo')], 'x.ts', 3), 'A\r\none\r\ntwo\r\n');
});
test('refuses incomplete, ambiguous or stale ranges without making a partial change', () => {
    assert.throws(() => editProjectText('A', [line(1, 1, 'new')], 'x.ts'), /version/);
    const valid = line(1, 2, 'new');
    for (const invalid of [line(0, 0, ''), line(1, 1, 'new'), line(3, 5.2, ''), line(3, 6, ''), line(2, 1, ''), { find:'C', replace:'D' }]) {
        assert.throws(() => update([valid, invalid]));
    }
});
test('the original exact edits still work and the assistant gets a usable fallback when they do not', () => {
    assert.equal(update([{ find: 'B', replace: 'b' }]), 'A\nb\nC\nD\nE');
    assert.throws(() => update([{ find:'stale', replace:'new' }]), e => e.fixHint.includes('startLine') && e.fixHint.includes('version'));
});
