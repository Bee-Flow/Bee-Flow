'use strict';
/**
 * core/documents/ooxml/pptx/selectionJob.mts: the 'pptx.selection' worker job. Shape refs become the
 * selection block, a whole-slide ref ("s4/bg", as the hit map names it) a slide line, and refs that
 * name nothing in the package are listed apart and left out of the block.
 *
 * Run: cd server && node --test core/documents/ooxml/pptx/selectionJob.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { runOoxmlJobInProcess } = require('../worker.mts');
const P = require('../../../../testUtils/ooxmlPptxFixtures');

const select = async (refs, file) => (await runOoxmlJobInProcess({ handler: 'pptx.selection', buffer: await P.layoutDeck(), args: { refs, file } })).result;

test('shape refs become the selection block with their roles; nothing is written', async () => {
    const out = await select(['s2/2', 's2/7'], 'Deck.pptx v3 = latest');
    assert.deepEqual(out.known, ['s2/2', 's2/7']);
    assert.deepEqual(out.unknown, []);
    assert.deepEqual(out.roles, { 's2/2': 'title', 's2/7': 'picture' });
    assert.ok(out.text.startsWith('Selection (Deck.pptx v3 = latest; slide '));
    assert.ok(out.text.includes('Edit with target {refs:["s2/2","s2/7"]}.'));
});

test('a whole-slide ref is a slide line with its own edit target', async () => {
    const out = await select(['s4/bg']);
    assert.deepEqual(out.roles, { 's4/bg': 'slide' });
    assert.ok(out.text.startsWith('Selection (whole slides):'));
    assert.ok(out.text.includes('s4 whole slide "Een foto als achtergrond": background, layout and everything on it'));
    assert.ok(out.text.endsWith('Edit whole slides with slides:"4" (set_background, add_shape, add_picture, set_slide_layout); shapes on them with slides:"4" and match:{role}, or their refs.'), out.text);
});

test('refs that name nothing are kept apart and out of the block', async () => {
    const out = await select(['s2/2', 's2/999', 's99/bg', 'nonsense']);
    assert.deepEqual(out.known, ['s2/2']);
    assert.deepEqual(out.unknown, ['s2/999', 's99/bg', 'nonsense']);
    assert.ok(!out.text.includes('999'));
});

test('no ref found: an empty block', async () => {
    const out = await select(['s7/1']);
    assert.equal(out.text, '');
    assert.deepEqual(out.known, []);
});
