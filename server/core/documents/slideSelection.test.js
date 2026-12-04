// @typecheck strict
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { slideBlocks, slideSelectionNote } = require('./slideSelection.mts');

test('slides are counted as the editor counts them: headings, a rule with content, not inside a fence', () => {
    const outline = '# Deck\n\n## One\n- a\n```chart\n## not a slide\n```\n---\n\n## Two\n- b\n\n---\nText after a rule\n# Three\n- c';
    assert.deepStrictEqual(slideBlocks(outline).map((b) => b.heading), ['One', 'Two', '', 'Three']);
});

test('a selection on slide 2 names that slide\'s heading', () => {
    const note = slideSelectionNote('# D\n## One\n- a\n## Two\n- bee line', { slide: 2, field: 'point', point: 1, text: 'bee', line: 'bee line' });
    assert.match(note, /point 1 of slide 2 \("Two"\) \(its line in the outline: "- bee line"\)/);
    assert.strictEqual(slideSelectionNote('# D', null), '');
});
