'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { designHeaderPresence, headerFactsOf } = require('./pdfHeaderFacts.mts');

const PAGES = [['Bakkerij Smit · Offerte', 'Offerte 2026-0412'], ['Subtotaal', 'Totaal']];

test('a header that asks to repeat is expected on every page and found where its words are', () => {
    const doc = { id: 'd1', bodyHtml: '<div class="doc-header-repeat">Bakkerij Smit · Offerte</div><h1>Offerte</h1>' };
    assert.deepEqual(designHeaderPresence(doc, PAGES), [true, false]);
});

test('a plain header or doc-header is a letterhead on page 1: the design says nothing about later pages', () => {
    assert.equal(designHeaderPresence({ id: 'd2', bodyHtml: '<header>Bakkerij Smit · Offerte</header><h1>Offerte</h1>' }, PAGES), null);
    assert.equal(designHeaderPresence({ id: 'd3', bodyHtml: '<div class="doc-header">Bakkerij Smit · Offerte</div>' }, PAGES), null);
});

test('doc-header-rest is not expected on page 1', () => {
    const doc = { id: 'd4', bodyHtml: '<div class="doc-header-rest">Bakkerij Smit · Offerte</div>' };
    assert.deepEqual(designHeaderPresence(doc, [['Offerte'], ['Bakkerij Smit · Offerte', 'Totaal']]), [null, true]);
});

test('the measured layout of the render wins over the markup', () => {
    const doc = { id: 'd5', bodyHtml: '<div class="doc-header-repeat">Bakkerij Smit · Offerte</div>' };
    const layout = { header: null };
    assert.equal(designHeaderPresence(doc, PAGES, layout), null);
    const lifted = { header: { repeats: true, firstPageOnly: false, text: 'Totaal' } };
    assert.deepEqual(designHeaderPresence(doc, PAGES, lifted), [null, true], 'the lifted header is drawn on every page: unread text is unknown, not missing');
});

test('the design answer feeds the per-page facts; without one the source lines are used', () => {
    const doc = { id: 'd6', bodyHtml: '<div class="doc-header-repeat">Bakkerij Smit · Offerte</div>' };
    const own = (texts) => designHeaderPresence(doc, texts);
    assert.deepEqual(headerFactsOf(null, own, PAGES).header, [true, false]);
});

/** A rebuilt quote as the PDF reads: the page header the browser draws in the top margin comes after the page's text. */
const LETTERHEAD = ['Industrieweg 14 · 3846 AB Harderwijk', 'KvK 91234567 · btw NL864209317B01', 'info@voltaris-installatie.example'];
const REBUILT = [['Offerte', 'Offertenummer: 2026-0412', 'Voorrijkosten 1 € 35,00', ...LETTERHEAD], ['Totalen', 'Planning', 'Akkoord', ...LETTERHEAD]];

test('replay: a lifted header whose <br> lines were read as one run of text is found on both pages; no "missing" fact', () => {
    const doc = { id: 'd7', bodyHtml: '<header class="doc-header-repeat"><img src="x"><p>Industrieweg 14 · 3846 AB Harderwijk<br>KvK 91234567 · btw NL864209317B01<br>info@voltaris-installatie.example</p></header>' };
    const glued = { header: { repeats: true, firstPageOnly: false, text: 'Industrieweg 14 · 3846 AB HarderwijkKvK 91234567 · btw NL864209317B01info@voltaris-installatie.example' } };
    const facts = headerFactsOf([[...LETTERHEAD, 'Offerte'], [...LETTERHEAD, 'Totalen']], (texts) => designHeaderPresence(doc, texts, glued), REBUILT);
    assert.deepEqual(facts, { header: [true, true], fact: null });
});

test('a lifted header whose text cannot be read on a page is not reported missing there; without a lift the source lines count at the end of a page too', () => {
    const doc = { id: 'd8', bodyHtml: '<div class="doc-header-repeat">Elders BV</div>' };
    const lifted = { header: { repeats: true, firstPageOnly: false, text: 'Iets heel anders dan de pagina' } };
    assert.deepEqual(designHeaderPresence(doc, REBUILT, lifted), [null, null]);
    assert.deepEqual(headerFactsOf([[...LETTERHEAD, 'Offerte'], [...LETTERHEAD, 'Totalen']], null, REBUILT), { header: [true, true], fact: null });
});
