'use strict';

/**
 * aiDataPayload.mts: the one way rows reach the AI model. Person columns as a profile unless the
 * owner opted in, the row cap, the Privacy Shield (replace what it finds, withhold a column it
 * could not check), and the measure query routed through it.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/warehouse/aiDataPayload.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { aiDataPayload, payloadNote, personalColumnsOf, shapeToolResult } = require('./aiDataPayload.mts');

const ROWS = [
    { id: 1, name: 'Ann Example', note: 'call Ann Example tomorrow', city: 'Utrecht' },
    { id: 2, name: 'Bob Sample', note: 'paid', city: 'Utrecht' },
    { id: 3, name: null, note: '', city: 'Delft' },
];

function deps(o = {}) {
    const calls = { detect: [], optedIn: 0 };
    return {
        calls,
        shieldCategories: async () => (o.categories ?? []),
        detect: async (text, categories) => {
            calls.detect.push({ text, categories });
            if (o.detect) return o.detect(text);
            return { entities: [] };
        },
        optedIn: async () => { calls.optedIn += 1; return new Set(o.opted ?? []); },
    };
}

test('person columns go as a profile: kind, rows, filled and distinct, never a value', async () => {
    const d = deps();
    const p = await aiDataPayload({ tool: 'app_query_data', rows: ROWS, personal: { name: 'name' }, shield: false }, d);
    assert.deepEqual(p.rows.map((r) => Object.keys(r)), [['id', 'note', 'city'], ['id', 'note', 'city'], ['id', 'note', 'city']]);
    assert.deepEqual(p.personalColumns, [{ key: 'name', kind: 'name', rows: 3, filled: 2, distinct: 2 }]);
    assert.match(payloadNote(p), /profile only .*name/);
});

test('the cap keeps the first rows and says it cut', async () => {
    const p = await aiDataPayload({ tool: 't', rows: ROWS, personal: {}, maxRows: 2, shield: false }, deps());
    assert.equal(p.rows.length, 2);
    assert.equal(p.truncated, true);
    const all = await aiDataPayload({ tool: 't', rows: ROWS, personal: {}, maxRows: 0, shield: false }, deps());
    assert.equal(all.rows.length, 3, '0 is no cap');
    assert.equal(all.truncated, false);
});

test('the owner\'s opt-in for the source or table lets the values through; anyone else\'s does not count', async () => {
    const base = { tool: 't', appId: 'app1', ownerId: 'owner', rows: ROWS, personal: { name: 'name' }, optInIds: ['tbl_x', 'conn_x'], shield: false };
    const on = await aiDataPayload(base, deps({ opted: ['conn_x'] }));
    assert.equal(on.rows[0].name, 'Ann Example');
    assert.equal(on.personalColumns, undefined);
    const other = await aiDataPayload(base, deps({ opted: ['conn_other'] }));
    assert.equal(other.rows[0].name, undefined);
    const failing = await aiDataPayload(base, { ...deps(), optedIn: async () => { throw new Error('db down'); } });
    assert.equal(failing.rows[0].name, undefined, 'an opt-in that cannot be read counts as none');
});

test('kept columns (a measure\'s numbers) are never masked or scanned', async () => {
    const d = deps({ categories: ['person'] });
    const p = await aiDataPayload({ tool: 't', rows: [{ total: 'Ann Example', k: 'x' }], personal: { total: 'name' }, keep: ['total'] }, d);
    assert.equal(p.rows[0].total, 'Ann Example');
    assert.ok(d.calls.detect.every((c) => !c.text.includes('Ann')), 'the kept column was not sent to the guard');
});

test('the Privacy Shield replaces what it finds by its category, per column', async () => {
    const d = deps({ categories: ['person'], detect: (text) => ({ entities: text.includes('Ann Example') ? [{ text: 'Ann Example', category: 'person' }] : [] }) });
    const p = await aiDataPayload({ tool: 't', rows: ROWS, personal: {} }, d);
    assert.equal(p.rows[0].name, '[person]');
    assert.equal(p.rows[0].note, 'call [person] tomorrow');
    assert.equal(p.rows[1].note, 'paid');
    assert.deepEqual(p.shield.categories, ['person']);
    assert.equal(p.shield.replaced, 2);
    assert.deepEqual(d.calls.detect.map((c) => c.categories), [['person'], ['person'], ['person']], 'one request per text column, with the organisation\'s categories');
});

test('a column the guard cannot check is withheld; a shield that cannot be read withholds every text column', async () => {
    const down = deps({ categories: ['person'], detect: (text) => (text.includes('Utrecht') ? null : { entities: [] }) });
    const p = await aiDataPayload({ tool: 't', rows: ROWS, personal: {} }, down);
    assert.deepEqual(p.shield.withheld, ['city']);
    assert.equal(p.rows[0].city, null);
    assert.equal(p.rows[0].note, 'call Ann Example tomorrow');
    assert.match(payloadNote(p), /could not check city/);

    const unread = await aiDataPayload({ tool: 't', rows: ROWS, personal: {} }, { ...deps(), shieldCategories: async () => { throw new Error('no config'); } });
    assert.deepEqual(unread.shield.withheld.sort(), ['city', 'name', 'note']);
    assert.equal(unread.rows[0].id, 1, 'numbers go as they are');
});

test('what goes out is what the guard read: a long cell is cut to the scanned part', async () => {
    const finds = (text) => ({ entities: text.includes('Ann Example') ? [{ text: 'Ann Example', category: 'person' }] : [] });
    const d = deps({ categories: ['person'], detect: finds });
    const long = `${'x'.repeat(450)} call Ann Example`;
    const p = await aiDataPayload({ tool: 't', rows: [{ note: long }], personal: {} }, d);
    assert.doesNotMatch(JSON.stringify(p.rows), /Ann Example/);
    assert.ok(p.rows[0].note.length <= 401, 'no text past the scanned part');
    assert.ok(p.rows[0].note.endsWith('…'));
});

test('nested objects and lists are read as their JSON, not passed by unscanned', async () => {
    const finds = (text) => ({ entities: text.includes('Ann Example') ? [{ text: 'Ann Example', category: 'person' }] : [] });
    const d = deps({ categories: ['person'], detect: finds });
    const rows = [{ id: 1, contact: { name: 'Ann Example', city: 'Delft' }, tags: ['Ann Example'], meta: { kind: 'a' } }];
    const p = await aiDataPayload({ tool: 't', rows, personal: {} }, d);
    assert.doesNotMatch(JSON.stringify(p.rows), /Ann Example/);
    assert.deepEqual(p.rows[0].meta, { kind: 'a' }, 'an object the guard found nothing in stays as it was');
    const down = await aiDataPayload({ tool: 't', rows, personal: {} }, deps({ categories: ['person'], detect: () => null }));
    assert.equal(down.rows[0].contact, null);
    assert.equal(down.rows[0].tags, null);
});

test('no shield set: nothing is sent to the guard', async () => {
    const d = deps();
    const p = await aiDataPayload({ tool: 't', rows: ROWS, personal: {} }, d);
    assert.equal(p.shield, undefined);
    assert.equal(d.calls.detect.length, 0);
});

test('a raw table\'s person columns: subject fields and the columns whose name says so', () => {
    const raw = { layer: 'raw', subjectFields: ['owner_ref'], fields: [{ key: 'email', type: 'text' }, { key: 'amount', type: 'number' }, { key: 'owner_ref', type: 'text' }] };
    assert.deepEqual(personalColumnsOf(raw), { email: 'email', owner_ref: 'subject' });
    assert.deepEqual(personalColumnsOf({ ...raw, layer: undefined }), { owner_ref: 'subject' }, 'an app table: only its subject fields');
});

test('a database or push source\'s raw table masks its person columns like any raw table, and the rows waiting in an inbox are in no table the AI reads', () => {
    const { personalFieldsOf } = require('./personalKeys.mts');
    const raw = { id: 'tbl_p', key: 'p_raw', layer: 'raw', subjectFields: ['owner_ref'], fields: [{ key: 'email', type: 'text' }, { key: 'amount', type: 'number' }, { key: 'owner_ref', type: 'text' }] };
    for (const kind of ['database', 'push']) {
        const model = { modelVersion: 2, tables: [raw], connectors: [{ id: 'c', kind, name: 'S', load: { target: 'tbl_p', strategy: kind === 'push' ? 'push' : 'incremental', key: ['owner_ref'] } }] };
        assert.deepEqual(personalFieldsOf(model, raw), { email: 'email', owner_ref: 'subject' }, kind);
        assert.equal(model.tables.some((tbl) => tbl['key'] === '_bf_inbox'), false, 'the inbox is no table of the model: no tool names it');
    }
});

test('the measure query: a group column on a subject field is masked, the measures stay', async () => {
    const draft = {
        appId: 'app1', userId: 'owner', dataModel: {
            tables: [{ id: 'tbl_c', key: 'customers', subjectFields: ['contact_name'], fields: [{ key: 'contact_name', type: 'text' }] }],
        },
    };
    const result = {
        columns: [{ key: 'customer', path: 'customer.contact_name', kind: 'group' }, { key: 'revenue', kind: 'measure' }],
        rows: [{ customer: 'Ann Example', revenue: 10 }, { customer: 'Bob Sample', revenue: 5 }],
    };
    const shaped = await shapeToolResult('app_query_measures', { measures: ['revenue'] }, draft, result, deps());
    assert.deepEqual(shaped.rows, [{ revenue: 10 }, { revenue: 5 }]);
    assert.equal(shaped.personalColumns[0].key, 'customer');
    assert.ok(!JSON.stringify(shaped).includes('Ann'));
    const untouched = { ok: true };
    assert.equal(await shapeToolResult('app_list_runs', {}, draft, untouched, deps()), untouched, 'other tools as they are');
});

test('a measure dataset\'s preview, saved through either tool: a group column on a subject field is masked', async () => {
    const draft = {
        appId: 'app1', userId: 'owner', dataModel: {
            tables: [{ id: 'tbl_c', key: 'customers', subjectFields: ['contact_name'], fields: [{ key: 'contact_name', type: 'text' }] }],
        },
    };
    const result = () => ({ datasetId: 'ds_1', kind: 'measures', preview: [{ contact_name: 'Ann Example', revenue: 10 }], rowCount: 1 });
    const calls = [
        ['app_upsert_measure_dataset', { name: 'Revenue', query: { measures: ['revenue'], by: ['customer.contact_name'] } }],
        ['app_upsert_dataset', { name: 'Revenue', descriptor: { kind: 'measures', measures: ['revenue'] } }],
    ];
    for (const [name, args] of calls) {
        const shaped = await shapeToolResult(name, args, draft, result(), deps());
        assert.deepEqual(shaped.preview, [{ revenue: 10 }], name);
        assert.ok(!JSON.stringify(shaped).includes('Ann'), name);
    }
});

// ── A person's value under another key: a dataset's aliases, a measure's groups ─────

const CRM = {
    tables: [
        { id: 'tbl_c', key: 'customers', subjectFields: ['email'], fields: [{ key: 'email', type: 'text' }, { key: 'city', type: 'text' }, { key: 'since', type: 'date' }] },
        { id: 'tbl_o', key: 'orders', fields: [{ key: 'amount', type: 'number' }, { key: 'customer', type: 'relation', relation: { table: 'tbl_c' } }] },
        { id: 'tbl_raw', key: 'leads_raw', name: 'Leads', layer: 'raw', subjectFields: ['email'], fields: [{ key: 'email', type: 'text' }] },
    ],
    measures: [{ id: 'm1', key: 'revenue', table: 'tbl_o', agg: { fn: 'sum', field: 'amount' } }],
};
const crmDraft = () => ({ appId: 'app1', userId: 'owner', dataModel: CRM });
const keysOf = (cols) => cols.map((col) => col['key']).sort();

test('a dataset over a raw table is refused: its preview would answer the rows to the model', async () => {
    const { applyUpsertDataset } = require('../builderTools/dataTools');
    const out = await applyUpsertDataset({ appId: 'app1', userId: 'owner', dataModel: CRM }, { name: 'Leads', tableId: 'tbl_raw', descriptor: { groupBy: [{ field: 'email', as: 'who' }], aggregates: [{ fn: 'count', as: 'n' }] } });
    assert.match(out.error, /is a raw table/);
});

test('a dataset\'s preview masks a person\'s value under its alias, a bucket, a relation and a min or max; a count stays', async () => {
    const descriptor = {
        groupBy: [{ field: 'email', as: 'who' }, { field: 'since', bucket: 'month' }, { field: 'city' }],
        aggregates: [{ fn: 'min', field: 'email', as: 'first' }, { fn: 'count_distinct', field: 'email', as: 'people' }],
    };
    const model = { ...CRM, tables: CRM.tables.map((t) => (t.id === 'tbl_c' ? { ...t, subjectFields: ['email', 'since'] } : t)) };
    const draft = { ...crmDraft(), dataModel: model };
    const result = { datasetId: 'ds_1', tableId: 'tbl_c', preview: [{ who: 'ann@example.test', since_month: '2026-01', city: 'Delft', first: 'ann@example.test', people: 2 }], rowCount: 1 };
    const shaped = await shapeToolResult('app_upsert_dataset', { name: 'People', tableId: 'tbl_c', descriptor }, draft, result, deps());
    assert.deepEqual(shaped.preview, [{ city: 'Delft', people: 2 }]);
    assert.deepEqual(keysOf(shaped.personalColumns), ['first', 'since_month', 'who']);
    const { descriptorPersonalKinds } = require('./aiDataPayload.mts');
    const kinds = descriptorPersonalKinds(CRM, CRM.tables[1], { groupBy: [{ field: 'customer', relatedField: 'email' }] });
    assert.equal(kinds.customer_email, 'subject', 'a group through a relation to a person column of the related table');
});

test('a saved dataset read with app_query_data answers its person keys masked', async () => {
    const { datasetRowsForAi } = require('./aiDataPayload.mts');
    const out = await datasetRowsForAi(crmDraft(), CRM.tables[0], { groupBy: [{ field: 'email', as: 'who' }], aggregates: [{ fn: 'count', as: 'n' }] }, [{ who: 'ann@example.test', n: 3 }], deps());
    assert.deepEqual(out.rows, [{ n: 3 }]);
    assert.deepEqual(keysOf(out.personalColumns), ['who']);
});

test('a measure split by a person\'s field through a relation, under its own name or an alias, is masked', async () => {
    const result = {
        columns: [{ key: 'customer_email', kind: 'by' }, { key: 'who', kind: 'by' }, { key: 'revenue', kind: 'measure' }],
        rows: [{ customer_email: 'ann@example.test', who: 'ann@example.test', revenue: 10 }],
    };
    const args = { measures: ['revenue'], by: [{ path: 'customer.email' }, { path: 'customer.email', as: 'who' }] };
    const shaped = await shapeToolResult('app_query_measures', args, crmDraft(), result, deps());
    assert.deepEqual(shaped.rows, [{ revenue: 10 }]);
    const preview = await shapeToolResult('app_upsert_measure_dataset', { name: 'R', query: args }, crmDraft(), { kind: 'measures', preview: [{ customer_email: 'ann@example.test', who: 'x', revenue: 1 }] }, deps());
    assert.deepEqual(preview.preview, [{ revenue: 1 }], 'the preview of a measure dataset as well');
});
