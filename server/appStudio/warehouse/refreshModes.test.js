'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * The record of how a refresh ran: its English comes from the dictionary the panel also reads, so a
 * reason without a dictionary line would show its bare code.
 */

const REASONS = [
    'recipe_invalid', 'not_raw', 'union', 'join_both', 'join_not_raw', 'two_keys', 'unpivot_and_key', 'unknown_step',
    'parts_off', 'first', 'recipe_changed', 'replaced', 'held', 'erased', 'small', 'load_running',
    'joined_changed', 'many_changed', 'parts_check', 'approved',
];

test('every reason a refresh runs whole has its English in the dictionary', async () => {
    const { wholeText } = await import('./refreshModes.mts');
    for (const reason of REASONS) assert.notEqual(wholeText(reason), reason, reason);
});

test('the record of a whole refresh fills the numbers and the table into the English', async () => {
    const { wholeMode, partsMode, periodMode } = await import('./refreshModes.mts');
    assert.deepEqual(wholeMode('first'), { mode: 'whole', reason: 'first', text: 'Whole: the first refresh of this table.' });
    assert.equal(wholeMode('small', { n: 1200 }).text, 'Whole: the table has 1,200 rows, fewer than refreshing in parts needs.');
    assert.equal(wholeMode('joined_changed', { table: 'Regions' }).text, 'Whole: Regions, which it brings columns from, changed.');
    assert.equal(partsMode(1204).text, 'In parts: 1,204 changed rows.');
    assert.equal(periodMode({ from: '2026-02-01', to: '2026-02-28' }, 31).text, 'Rebuilt 2026-02-01 to 2026-02-28: 31 rows.');
});
