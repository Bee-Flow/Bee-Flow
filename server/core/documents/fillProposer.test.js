'use strict';
/**
 * "Let Bee fill in from a source" (fillProposer.mts) with the model, the
 * Privacy Shield and the usage log handed in: what goes out (only the empty
 * fields and the source), and what is kept of the answer (values that fit an
 * empty field). The contract code is the real one.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeFillProposer, PROPOSE_TOOL, MAX_SOURCE_CHARS } = require('./fillProposer.mts');

const contract = () => require('./documentContract');
const DOC = {
    id: 'd1', name: 'Offerte', docType: 'quote', kind: 'document', bodyHtml: '<p>{{customer.name}} {{date}} {{summary}}</p>',
    settings: {
        contract: { parameters: [
            { key: 'customer.name', type: 'text', label: 'Klantnaam', required: true },
            { key: 'date', type: 'date', label: 'Documentdatum', required: true },
            { key: 'summary', type: 'text', label: 'Samenvatting', required: true },
            { key: 'lines', type: 'list', label: 'Offerteregels', required: true, fields: [{ key: 'description', type: 'text', label: 'Omschrijving' }, { key: 'amount', type: 'number', label: 'Bedrag' }] },
            { key: 'total', type: 'number', label: 'Totaal', required: false, calculate: { op: 'sum', list: 'lines', field: 'amount' } },
        ] },
        sampleValues: { summary: 'Al ingevuld door de persoon.' },
    },
};
const MEETING = { kind: 'meeting', name: 'Overleg De Vries', text: 'De Vries BV wil op 2026-12-01 een offerte voor twee werkplekken van 1200 euro elk.' };
const WHO = { userId: 'u1', orgId: 'org1' };

function kit(answer, over = {}) {
    const seen = { asked: [], usage: [] };
    const deps = {
        resolveModel: async () => 'model-fast',
        scan: async () => ({ action: 'allow' }),
        restore: (text) => text,
        ask: async (modelId, messages, tool) => { seen.asked.push({ modelId, messages, tool }); return { structured: answer, usage: { input_tokens: 10 } }; },
        logUsage: async (entry) => { seen.usage.push(entry); },
        contract,
        ...over,
    };
    return { propose: makeFillProposer(deps), seen };
}

test('only the empty, fillable fields and the source go out, and the answer keeps the values that fit', async () => {
    const { propose, seen } = kit({ proposals: [
        { key: 'customer.name', value: 'De Vries BV' },
        { key: 'date', value: '2026-12-01' },
        { key: 'lines', value: JSON.stringify([{ description: 'Werkplek', amount: '1200' }, { description: 'Werkplek', amount: '1200' }]) },
        { key: 'summary', value: 'Overwrites what the person typed' },
        { key: 'total', value: '2400' },
        { key: 'unknown', value: 'x' },
    ] });
    const out = await propose(DOC, MEETING, WHO);
    assert.deepEqual(out.source, { kind: 'meeting', name: 'Overleg De Vries' });
    assert.deepEqual(out.proposals.map((p) => p.key), ['customer.name', 'date', 'lines']);
    assert.deepEqual(out.proposals[2].value, [{ description: 'Werkplek', amount: 1200 }, { description: 'Werkplek', amount: 1200 }]);
    assert.equal(seen.asked[0].tool, PROPOSE_TOOL);
    const sent = JSON.parse(seen.asked[0].messages[1].content);
    assert.deepEqual(sent.fields.map((f) => f.key), ['customer.name', 'date', 'lines'], 'a filled-in and a calculated field are not asked for');
    assert.equal(sent.source.text, MEETING.text);
    assert.match(seen.asked[0].messages[0].content, /never guess or invent/);
    assert.equal(seen.usage.length, 1);
});

test('a value that does not fit its field is dropped, not proposed', async () => {
    const { propose } = kit({ proposals: [{ key: 'date', value: 'next Tuesday' }, { key: 'lines', value: 'not json' }, { key: 'customer.name', value: '' }] });
    const out = await propose(DOC, MEETING, WHO);
    assert.deepEqual(out.proposals, []);
});

test('a long source is cut before it goes out', async () => {
    const { propose, seen } = kit({ proposals: [] });
    await propose(DOC, { ...MEETING, text: 'x'.repeat(MAX_SOURCE_CHARS + 500) }, WHO);
    assert.equal(JSON.parse(seen.asked[0].messages[1].content).source.text.length, MAX_SOURCE_CHARS);
});

test('nothing to fill in or an empty source asks no model', async () => {
    const { propose, seen } = kit({ proposals: [] });
    const full = { ...DOC, settings: { ...DOC.settings, sampleValues: { 'customer.name': 'A', date: '2026-01-01', summary: 'B', lines: [{ description: 'C', amount: 1 }] } } };
    assert.deepEqual((await propose(full, MEETING, WHO)).proposals, []);
    assert.deepEqual((await propose(DOC, { ...MEETING, text: '  ' }, WHO)).proposals, []);
    assert.equal(seen.asked.length, 0);
});

test('masked values are put back, and a refusal of the shield or no model is said with its own status', async () => {
    const masked = kit({ proposals: [{ key: 'customer.name', value: '[PERSON_1] BV' }] }, {
        scan: async () => ({ action: 'redact', redactedText: JSON.stringify({ source: { text: 'masked' } }), tokenMap: { '[PERSON_1]': 'De Vries' } }),
        restore: (text, map) => text.replace('[PERSON_1]', map['[PERSON_1]']),
    });
    assert.deepEqual((await masked.propose(DOC, MEETING, WHO)).proposals, [{ key: 'customer.name', value: 'De Vries BV' }]);
    const blocked = kit({ proposals: [] }, { scan: async () => ({ action: 'block' }) });
    await assert.rejects(blocked.propose(DOC, MEETING, WHO), (e) => e.status === 422 && e.errorClass === 'fill_propose_blocked');
    const none = kit({ proposals: [] }, { resolveModel: async () => null });
    await assert.rejects(none.propose(DOC, MEETING, WHO), (e) => e.status === 503 && e.errorClass === 'fill_propose_no_model');
    const junk = kit({ nothing: true });
    await assert.rejects(junk.propose(DOC, MEETING, WHO), (e) => e.status === 502);
});
