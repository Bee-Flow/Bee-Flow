'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { starters } = require('./documentStarters');

const nameOf = (locale, id) => starters(locale).find((s) => s.id === id)?.name;

test('a starter is named as its document type is: Quote and Security statement', () => {
    assert.strictEqual(nameOf('en', 'proposal'), 'Quote');
    assert.strictEqual(starters('en').find((s) => s.id === 'proposal')?.docType, 'quote');
    assert.strictEqual(nameOf('en', 'security'), 'Security statement');
});

test('in Dutch: Offerte and Beveiligingsverklaring', () => {
    assert.strictEqual(nameOf('nl', 'proposal'), 'Offerte');
    assert.strictEqual(nameOf('nl', 'security'), 'Beveiligingsverklaring');
});

test('no field repeats its label as its help line', () => {
    for (const locale of ['en', 'nl']) {
        for (const s of starters(locale)) {
            for (const field of s.settings.contract.parameters) {
                assert.notStrictEqual(String(field.summary || '').trim().toLowerCase(), String(field.label).trim().toLowerCase(), `${s.id}.${field.key}`);
            }
        }
    }
});

test('the total of a quote and an invoice stands apart from the table above it', () => {
    for (const id of ['proposal', 'invoice']) {
        const s = starters('en').find((x) => x.id === id);
        assert.match(s.bodyHtml, /<\/table><p class="doc-total">/);
        assert.match(s.css, /table \{[^}]*margin: 12pt 0/);
        assert.match(s.css, /\.doc-total \{[^}]*margin-top: 12pt/);
    }
});

test('the rule against invented customer facts is said once, in the template\'s instructions, not at every field', () => {
    for (const locale of ['en', 'nl']) {
        for (const s of starters(locale)) {
            assert.match(s.settings.contract.instructions, /never invent|verzin nooit/, `${locale} ${s.id}`);
            for (const field of s.settings.contract.parameters) assert.ok(!field.instructions, `${locale} ${s.id}.${field.key}`);
        }
    }
});

const linesOf = (locale, id) => starters(locale).find((s) => s.id === id).settings.contract.parameters.find((field) => field.key === 'lines');

test('the Dutch quote is an Offerte throughout: its name, its heading, and line items that are no invoice lines', () => {
    const quote = starters('nl').find((s) => s.id === 'proposal');
    assert.strictEqual(quote.name, 'Offerte');
    assert.match(quote.bodyHtml, /<h1>Offerte<\/h1>/);
    assert.strictEqual(quote.settings.autoName.base, 'Offerte');
    assert.strictEqual(linesOf('nl', 'proposal').label, 'Offerteregels');
    assert.doesNotMatch(JSON.stringify(quote), /[Ff]actuur/);
    assert.strictEqual(linesOf('nl', 'invoice').label, 'Factuurregels');
    assert.strictEqual(linesOf('en', 'proposal').label, 'Line items');
});
