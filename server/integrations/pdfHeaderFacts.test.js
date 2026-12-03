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
    assert.deepEqual(designHeaderPresence(doc, PAGES, lifted), [false, true]);
});

test('the design answer feeds the per-page facts; without one the source lines are used', () => {
    const doc = { id: 'd6', bodyHtml: '<div class="doc-header-repeat">Bakkerij Smit · Offerte</div>' };
    const own = (texts) => designHeaderPresence(doc, texts);
    assert.deepEqual(headerFactsOf(null, own, PAGES).header, [true, false]);
});
