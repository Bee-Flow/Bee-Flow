'use strict';
// A document made from a template is named after its customer, while nobody chose a name (autoName.mts).
const test = require('node:test');
const assert = require('node:assert/strict');
const { applyTemplateValues } = require('./templateValues.mts');
const { copySettings } = require('./documentCopy.mts');
const { starters } = require('./documentStarters');

const CONTRACT = { parameters: [{ key: 'customer.name', type: 'text', label: 'Customer name', required: true }, { key: 'date', type: 'date', label: 'Date' }] };

function storeWith(doc) {
    const calls = [];
    return {
        calls,
        async getDocument() { return structuredClone(doc); },
        async updateDocument(_id, _userId, updates) {
            calls.push(updates);
            Object.assign(doc, { settings: updates.settings, ...(updates.name ? { name: updates.name } : {}), versionId: `${doc.versionId}+` });
            return structuredClone(doc);
        },
    };
}
const docNamed = (name) => ({ id: 'd1', name, kind: 'document', bodyHtml: '<p>{{customer.name}}</p>', versionId: 'v1', settings: { contract: CONTRACT, autoName: { base: 'Quote' } } });

test('a quote is named "Quote – <customer>" once the customer is filled in, and follows a corrected customer', async () => {
    const doc = docNamed('Quote');
    const store = storeWith(doc);
    await applyTemplateValues({ store, doc: structuredClone(doc), given: { 'customer.name': 'Acme  BV' }, userId: 'u1', origin: 'user' });
    assert.equal(store.calls.at(-1).name, 'Quote – Acme BV');
    assert.deepEqual(store.calls.at(-1).settings.autoName, { base: 'Quote', value: 'Quote – Acme BV' });
    await applyTemplateValues({ store, doc: structuredClone(doc), given: { 'customer.name': 'Acme Group' }, userId: 'u1', origin: 'ai' });
    assert.equal(store.calls.at(-1).name, 'Quote – Acme Group');
});

test('a name the person chose is kept', async () => {
    const doc = docNamed('Offer for the board');
    const store = storeWith(doc);
    await applyTemplateValues({ store, doc: structuredClone(doc), given: { 'customer.name': 'Acme' }, userId: 'u1', origin: 'user' });
    assert.equal(store.calls.at(-1).name, undefined);
});

test('the base is the template\'s name: recorded when a document is made from a template or a built-in one', () => {
    const copied = copySettings({ id: 't1', kind: 'template', name: 'Our offer', versionId: 'v3', settings: { contract: CONTRACT, autoName: { base: 'Quote' } } }, 'document');
    assert.deepEqual(copied.autoName, { base: 'Our offer' });
    const asTemplate = copySettings({ id: 'd1', kind: 'document', name: 'Quote – Acme', settings: { autoName: { base: 'Quote', value: 'Quote – Acme' } } }, 'template');
    assert.equal(asTemplate.autoName, undefined);
    const quote = starters('nl').find((s) => s.id === 'proposal');
    assert.deepEqual(quote.settings.autoName, { base: 'Offerte' });
});
