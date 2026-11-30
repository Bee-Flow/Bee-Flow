'use strict';
// A calculated field (the total of a quote): the document works it out from a list, nobody types it.
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareDocument, normalizeContract } = require('./documentContract');
const { starters } = require('./documentStarters');

const quote = (locale = 'en') => starters(locale).find((s) => s.id === 'proposal');
const base = { 'customer.name': 'Example', date: '2026-11-27', summary: 'Scope' };

test('a calculated field is a number summing one column of a list, never required', () => {
    const contract = normalizeContract({ parameters: [
        { key: 'lines', type: 'list', fields: [{ key: 'amount', type: 'number' }] },
        { key: 'total', type: 'number', required: true, calculate: { op: 'sum', list: 'lines', field: 'amount' } },
    ] });
    const total = contract.parameters.find((p) => p.key === 'total');
    assert.deepEqual(total.calculate, { op: 'sum', list: 'lines', field: 'amount' });
    assert.equal(total.required, false);
    assert.throws(() => normalizeContract({ parameters: [{ key: 't', type: 'text', calculate: { op: 'sum', list: 'lines', field: 'amount' } }] }), /calculated/i);
    assert.throws(() => normalizeContract({ parameters: [{ key: 't', type: 'number', calculate: { op: 'sum', list: 'nope', field: 'amount' } }] }), /calculated/i);
});

test('the quote total is the sum of its line items, whatever was typed for it', () => {
    const fill = prepareDocument(quote(), { ...base, total: 1, lines: [{ description: 'Work', amount: 1200 }, { description: 'Travel', amount: '120,5' }] });
    assert.equal(fill.valid, true, JSON.stringify(fill.issues));
    assert.match(fill.bodyHtml, /class="doc-total">Total: 1320.5</);
});

test('a quote without line items is not complete, and its total is never asked for', () => {
    const fill = prepareDocument(quote(), base);
    assert.equal(fill.valid, false);
    assert.deepEqual(fill.issues.filter((i) => i.code === 'required').map((i) => i.key), ['lines']);
});

test('starter fields carry a help line for people, not the instruction for the assistant', () => {
    for (const locale of ['en', 'nl']) {
        for (const s of starters(locale)) {
            for (const field of s.settings.contract.parameters) {
                assert.ok(String(field.summary || '').trim(), `${locale} ${s.id}.${field.key} has a help line`);
                assert.doesNotMatch(field.summary, /verified|geverifieerd|invent|verzin/i, `${locale} ${s.id}.${field.key}`);
            }
        }
    }
    const total = quote().settings.contract.parameters.find((p) => p.key === 'total');
    assert.deepEqual(total.calculate, { op: 'sum', list: 'lines', field: 'amount' });
    assert.equal(total.label, 'Total');
});

test('nobody fills in a calculated field: the form and the assistant are told so, and it does not count as one to go', () => {
    const c = require('./documentContract');
    const { mergeValues, progress, describeField } = require('./templateValues.mts');
    const doc = { id: 'd1', name: 'Quote', ...quote() };
    const contract = c.getContract(doc);
    const merged = mergeValues(contract, {}, { total: 5, 'customer.name': 'Example' }, c);
    assert.deepEqual(merged.rejected.map((r) => r.key), ['total']);
    assert.equal(merged.values.total, undefined);
    const state = progress(doc, contract, { ...base, lines: [{ description: 'Work', amount: 10 }] }, c);
    assert.equal(state.total, contract.parameters.length - 1);
    assert.equal(state.filled, state.total);
    assert.equal(state.complete, true);
    const described = describeField(contract.parameters.find((p) => p.key === 'total'));
    assert.match(described.calculated, /never set or ask for it/);
});
