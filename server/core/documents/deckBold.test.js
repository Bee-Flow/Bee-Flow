// @typecheck strict
/**
 * Bold in a presentation's points: `**…**` in an outline bullet is kept as bold runs (deckBase boldRuns),
 * painted bold by the slide HTML and the .pptx builder, and written back by deckToMarkdown, so a
 * point the outline marks bold shows bold everywhere the deck is drawn.
 *
 * Run: node --test core/documents/deckBold.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { normalizeDeck, deckToMarkdown } = require('./deckModel');
const { boldRuns } = require('./deckBase');
const { bulletRuns } = require('./office/officegenPptxBase');
const { _test } = require('./render/documentRenderer');

/** normalizeDeck answers a plain object; the tests read its slides. @param {unknown} input @returns {{ slides: { bullets: any[] }[] }} */
const deckOf = (input) => /** @type {any} */ (normalizeDeck(/** @type {any} */ (input)));

const OUTLINE = '# Thuiswerken\n\n## Voordelen\n- **Meer focus door minder reizen**\n- Minder kosten\n- **Rust:** minder onderbrekingen\n';

test('a bold point keeps its bold parts as runs; the text stays plain', () => {
    const [focus, costs, rest] = deckOf(OUTLINE).slides[0].bullets;
    assert.deepStrictEqual(focus, { text: 'Meer focus door minder reizen', level: 0, runs: [{ text: 'Meer focus door minder reizen', bold: true }] });
    assert.deepStrictEqual(costs, { text: 'Minder kosten', level: 0 });
    assert.deepStrictEqual(rest.runs, [{ text: 'Rust:', bold: true }, { text: ' minder onderbrekingen' }]);
    assert.strictEqual(rest.text, 'Rust: minder onderbrekingen');
});

test('runs never show other words than the text', () => {
    assert.strictEqual(boldRuns('geen vet'), null);
    assert.strictEqual(boldRuns('**'), null);
    assert.deepStrictEqual(boldRuns('a __b__ c'), [{ text: 'a ' }, { text: 'b', bold: true }, { text: ' c' }]);
});

test('a JSON point marked bold is bold', () => {
    const deck = deckOf({ title: 'D', slides: [{ title: 'S', bullets: [{ text: 'Eerste', bold: true }, 'Tweede'] }] });
    assert.deepStrictEqual(deck.slides[0].bullets[0].runs, [{ text: 'Eerste', bold: true }]);
    assert.strictEqual(deck.slides[0].bullets[1].runs, undefined);
});

test('the slide HTML paints the bold part bold', () => {
    const html = _test.deckToSlidesHtml(normalizeDeck(OUTLINE), {});
    assert.ok(html.includes('<strong>Meer focus door minder reizen</strong>'));
    assert.ok(html.includes('<strong>Rust:</strong> minder onderbrekingen'));
    assert.ok(!html.includes('**'));
});

test('the .pptx gets a bold run, the paragraph options on its first run and the break on its last', () => {
    const th = { text: '222222', bodyFont: 'Arial' };
    const runs = bulletRuns(deckOf(OUTLINE).slides[0].bullets, th);
    assert.deepStrictEqual(runs.map((r) => [r.text, Boolean(r.options.bold), Boolean(r.options.bullet), Boolean(r.options.breakLine)]), [
        ['Meer focus door minder reizen', true, true, true],
        ['Minder kosten', false, true, true],
        ['Rust:', true, true, false],
        [' minder onderbrekingen', false, false, true],
    ]);
});

test('the outline round-trips with its bold parts', () => {
    const md = deckToMarkdown(normalizeDeck(OUTLINE));
    assert.ok(md.includes('- **Meer focus door minder reizen**\n- Minder kosten\n- **Rust:** minder onderbrekingen'), md);
});
