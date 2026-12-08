/**
 * The table lookup core (tableLookup.mts) without a database: what a model may
 * ask, how a search becomes filters, how a result is cut to size and what a
 * timeout answers. The same lookups on the real engines are in
 * tableLookup.engines.test.js.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/tableLookup.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const L = require('./tableLookup.mts');
const { FILTER_OPS } = require('./dataModel/vocabulary');
const { countFilterLeaves } = require('../../shared/expr/filterGroups.mjs');

const PRICES = {
    id: 'tbl_prices',
    key: 'prices',
    fields: [
        { id: 'fld_code', key: 'code', type: 'text', indexed: true },
        { id: 'fld_desc', key: 'description', type: 'text', fulltext: true, label: 'Description' },
        { id: 'fld_note', key: 'note', type: 'text' },
        { id: 'fld_brand', key: 'brand', type: 'text' },
        { id: 'fld_extra', key: 'extra', type: 'richtext' },
        { id: 'fld_cat', key: 'category', type: 'select', options: ['cable', 'switch', { value: 'lamp', label: 'Lamp' }] },
        { id: 'fld_price', key: 'price', type: 'number' },
        { id: 'fld_calc', key: 'calc', type: 'computed', computed: { expr: 'price * 2' } },
    ],
};
const ALL = { where: '1=1', params: [] };
const COLUMNS = ['code', 'description', 'note', 'brand', 'extra', 'category', 'price', 'calc'];

function target(over = {}) {
    const calls = [];
    return {
        calls,
        target: {
            table: { id: 'tbl_prices', name: 'Price list' },
            tableMeta: over.tableMeta || PRICES,
            accessFilter: ALL,
            dialect: 'pg',
            columns: over.columns || COLUMNS,
            query: async (sql, params) => {
                calls.push({ sql, params });
                if (over.query) return over.query(sql, params, calls.length);
                return { rows: [] };
            },
        },
    };
}

const CAPS = L.chatLookupCaps();
const parse = (args, over) => L.parseLookup(args, target(over).target, CAPS);

// ── parseLookup ─────────────────────────────────────────────────────

test('a filter on a column outside the grant, or on a person column, is refused by name', () => {
    assert.match(parse({ filters: [{ field: 'secret', op: 'eq', value: 1 }] }).error, /"secret" is not a column you may filter on/);
    assert.match(parse({ filters: [{ field: 'created_by', op: 'eq', value: 'u1' }] }).error, /not a column you may filter on/);
    assert.match(parse({ filters: [{ field: 'org_id', op: 'eq', value: 'o1' }] }).error, /not a column you may filter on/);
    assert.match(parse({ sort: { field: 'created_by' } }).error, /not a column you may sort on/);
    assert.ok(parse({ sort: { field: 'created_at', dir: 'asc' } }).plan, 'timestamps may be sorted on');
    assert.ok(parse({ filters: [{ field: 'updated_at', op: 'gt', value: '2026-01-01' }] }).plan);
});

test('a read-time computed column cannot be filtered on', () => {
    assert.match(parse({ filters: [{ field: 'calc', op: 'gt', value: 1 }] }).error, /not a column you may filter on/);
});

test('an op outside FILTER_OPS is refused; search is accepted', () => {
    assert.match(parse({ filters: [{ field: 'price', op: 'like', value: '%a%' }] }).error, /"like" is not an operator/);
    const { plan } = parse({ filters: [{ field: 'description', op: 'search', value: 'haco b16a' }] });
    assert.deepStrictEqual(plan.filters, [{ field: 'description', op: 'search', value: 'haco b16a' }]);
});

test('a search without a word is refused, never read as every row', () => {
    assert.match(parse({ search: '--' }).error, /search has no words/i);
    assert.match(parse({ filters: [{ field: 'note', op: 'search', value: ' - ' }] }).error, /search has no words/i);
    assert.match(parse({ lookups: [{ search: '()' }] }).error, /search has no words/i);
});

test('search_fields must be granted text or richtext columns', () => {
    assert.match(parse({ search: 'x', search_fields: ['price'] }).error, /"price" cannot be searched/);
    assert.match(parse({ search: 'x', search_fields: ['secret'] }).error, /"secret" cannot be searched/);
    const { plan } = parse({ search: 'x', search_fields: ['note', 'extra'] });
    assert.deepStrictEqual(plan.searchFields, ['note', 'extra']);
});

test('the word-search columns are searched by default', () => {
    const { plan } = parse({ search: 'haco b16a' });
    assert.deepStrictEqual(plan.searchFields, ['description']);
    assert.deepStrictEqual(L.lookupFilters(plan, plan.lookups[0]).filters, [{ field: 'description', op: 'search', value: 'haco b16a' }]);
});

test('without a word-search column the first three text columns are searched, and the result says so', () => {
    const meta = { ...PRICES, fields: PRICES.fields.map((f) => ({ ...f, fulltext: false })) };
    const { plan } = parse({ search: 'x' }, { tableMeta: meta });
    assert.deepStrictEqual(plan.searchFields, ['code', 'description', 'note']);
    assert.ok(plan.notes.some((n) => /searched only code, description, note/.test(n)), plan.notes.join('|'));
});

test('several search columns: every word must appear in one of them', () => {
    const { plan } = parse({ search: 'haco b16a', search_fields: ['note', 'brand'] });
    const { filters, match } = L.lookupFilters(plan, plan.lookups[0]);
    assert.strictEqual(match, 'all');
    assert.deepStrictEqual(filters, [
        { any: [{ field: 'note', op: 'search', value: 'haco' }, { field: 'brand', op: 'search', value: 'haco' }] },
        { any: [{ field: 'note', op: 'search', value: 'b16a' }, { field: 'brand', op: 'search', value: 'b16a' }] },
    ]);
});

test('match "any" ORs the filters among themselves; the search stays ANDed', () => {
    const { plan } = parse({
        search: 'haco', match: 'any',
        filters: [{ field: 'price', op: 'lt', value: 5 }, { field: 'category', op: 'eq', value: 'cable' }],
    });
    const { filters, match } = L.lookupFilters(plan, plan.lookups[0]);
    assert.strictEqual(match, 'all');
    assert.deepStrictEqual(filters, [
        { any: [{ field: 'price', op: 'lt', value: 5 }, { field: 'category', op: 'eq', value: 'cable' }] },
        { field: 'description', op: 'search', value: 'haco' },
    ]);
});

test('the leaf count stays within the compiler cap at 12 words, 3 fields and 10 filters', () => {
    const words = Array.from({ length: 14 }, (_, i) => `w${i}`).join(' ');
    const filters = Array.from({ length: 10 }, () => ({ field: 'price', op: 'gt', value: 1 }));
    const { plan } = parse({ search: words, search_fields: ['note', 'brand', 'extra'], filters });
    const built = L.lookupFilters(plan, plan.lookups[0]);
    assert.ok(countFilterLeaves(built.filters) <= 50, String(countFilterLeaves(built.filters)));
    assert.match(parse({ filters: [...filters, filters[0]] }).error, /At most 10 conditions/);
});

test('fields is a projection of the granted columns; the default names what it left out', () => {
    assert.match(parse({ fields: ['secret'] }).error, /"secret" is not a column/);
    assert.deepStrictEqual(parse({ fields: ['code', 'price'] }).plan.fields, ['code', 'price']);
    const many = Array.from({ length: 15 }, (_, i) => ({ id: `f${i}`, key: `c${i}`, type: 'text' }));
    const { plan } = parse({}, { tableMeta: { key: 'wide', fields: many }, columns: many.map((f) => f.key) });
    assert.strictEqual(plan.fields.length, 12);
    assert.ok(plan.notes.some((n) => /c12, c13, c14/.test(n)));
});

test('limits: 10 rows by default and 50 at most; 3 per lookup by default and 10 at most', () => {
    assert.strictEqual(parse({}).plan.limit, 10);
    assert.strictEqual(parse({ limit: 500 }).plan.limit, 50);
    assert.strictEqual(parse({ lookups: [{ search: 'a' }] }).plan.limit, 3);
    assert.strictEqual(parse({ lookups: [{ search: 'a' }], limit: 40 }).plan.limit, 10);
    const tooMany = Array.from({ length: 11 }, () => ({ search: 'a' }));
    assert.match(parse({ lookups: tooMany }).error, /At most 10 lookups/);
    assert.ok(L.parseLookup({ lookups: Array.from({ length: 25 }, () => ({ search: 'a' })) }, target().target, L.stepLookupCaps()).plan);
});

test('lookups and a top-level search do not mix; a lookup needs words or a filter', () => {
    assert.match(parse({ search: 'a', lookups: [{ search: 'b' }] }).error, /inside each lookup/);
    assert.match(parse({ lookups: [{}] }).error, /lookup 1 has no search and no filters/);
});

test('describeColumns marks word search, indexed and select options', () => {
    const cols = L.describeColumns(PRICES, ['code', 'description', 'category', 'price', 'calc']);
    assert.deepStrictEqual(cols.find((c) => c.key === 'code').flags, ['indexed']);
    assert.deepStrictEqual(cols.find((c) => c.key === 'description').flags, ['word search']);
    assert.deepStrictEqual(cols.find((c) => c.key === 'category').options, ['cable', 'switch', 'lamp']);
    assert.ok(!cols.some((c) => c.key === 'calc'), 'a column that cannot be read is not described');
    const line = L.renderTableLine({ id: 'tbl_prices', name: 'Price list', columns: cols });
    assert.match(line, /description "Description" \(text, word search\)/);
    assert.match(line, /category \(select: cable\|switch\|lamp\)/);
});

test('a table line stays within its budget and says how many columns it left out', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ key: `column_with_a_long_name_${i}`, type: 'text' }));
    const line = L.renderTableLine({ id: 't', name: 'Wide', columns: L.describeColumns({ fields: many }, many.map((f) => f.key)) });
    assert.ok(line.length <= 1300, String(line.length));
    assert.match(line, /\+\d+ more columns/);
});

test('the parameters take their op list from FILTER_OPS', () => {
    const params = L.lookupToolParameters({ idParam: 'datatable_id', ids: ['a'], maxLookups: 10, maxLimit: 50, lookupMaxLimit: 10 });
    assert.deepStrictEqual(params.properties.filters.items.properties.op.enum, [...FILTER_OPS]);
    assert.deepStrictEqual(params.properties.datatable_id.enum, ['a']);
    assert.strictEqual(params.properties.lookups.maxItems, 10);
});

// ── compact ─────────────────────────────────────────────────────────

test('compact cuts long strings and object cells with an ellipsis', () => {
    const { plan } = parse({ fields: ['note', 'extra'] });
    const out = L.compact([{ i: 0, rows: [{ id: 'r1', note: 'x'.repeat(400), extra: { a: 'y'.repeat(400) } }] }], plan, { ...CAPS, withIds: true });
    assert.strictEqual(out.results[0].note.length, 301);
    assert.ok(out.results[0].note.endsWith('…'));
    assert.ok(out.results[0].extra.endsWith('…'), 'an object cell is cut visibly too');
    assert.strictEqual(out.results[0].row_id, 'r1');
});

test('compact leaves out empty cells and ids unless asked', () => {
    const { plan } = parse({ fields: ['code', 'note'] });
    const out = L.compact([{ i: 0, rows: [{ id: 'r1', code: 'A', note: '' }] }], plan, { ...CAPS, withIds: false });
    assert.deepStrictEqual(out.results, [{ code: 'A' }]);
});

test('compact drops rows from the end to fit, keeps each lookup\'s first row, and parses', () => {
    const { plan } = parse({ lookups: [{ search: 'a' }, { search: 'b' }], fields: ['note'] });
    const rows = (p) => Array.from({ length: 3 }, (_, k) => ({ id: `${p}${k}`, note: `${p}`.repeat(250) }));
    const out = L.compact([{ i: 0, rows: rows('a') }, { i: 1, rows: rows('b') }], plan, { ...CAPS, withIds: true, maxChars: 900 });
    assert.strictEqual(out.cut, true);
    assert.ok(out.dropped > 0);
    assert.ok(out.results.some((r) => r.row_id === 'a0'));
    assert.ok(out.results.some((r) => r.row_id === 'b0'));
    assert.ok(JSON.stringify(out.results).length <= 900);
    assert.doesNotThrow(() => JSON.parse(JSON.stringify(out)));
});

// ── runLookup ───────────────────────────────────────────────────────

test('the total query runs only when there is a second page', async () => {
    const one = target({ query: () => ({ rows: [{ id: 'r1', code: 'A' }] }) });
    const r1 = await L.lookup(one.target, { search: 'a' }, CAPS);
    assert.strictEqual(one.calls.length, 1, 'one query, no count');
    assert.strictEqual(r1.output.total, 1);
    assert.strictEqual(r1.output.has_more, false);

    const many = target({
        query: (sql, params, n) => (n === 1
            ? { rows: Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, code: 'A' })) }
            : { rows: [{ total: 1001 }] }),
    });
    process.env.TABLE_LOOKUP_COUNT_CAP = '1000';
    try {
        const r2 = await L.lookup(many.target, { search: 'a' }, CAPS);
        assert.strictEqual(many.calls.length, 2);
        assert.match(many.calls[1].sql, /LIMIT \?\) "capped"$/);
        assert.strictEqual(many.calls[1].params.at(-1), 1001);
        assert.strictEqual(r2.output.returned, 10);
        assert.strictEqual(r2.output.total, 1000);
        assert.strictEqual(r2.output.total_capped, true);
    } finally {
        delete process.env.TABLE_LOOKUP_COUNT_CAP;
    }
});

test('the total is exact by default, far beyond a page, and 0 counts without a cap', async () => {
    const page = { rows: Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, code: 'A' })) };
    const many = target({ query: (sql, params, n) => (n === 1 ? page : { rows: [{ total: 4210 }] }) });
    const r = await L.lookup(many.target, { search: 'a' }, CAPS);
    assert.strictEqual(r.output.total, 4210);
    assert.ok(!r.output.total_capped);
    assert.strictEqual(many.calls[1].params.at(-1), 1_000_001);
    process.env.TABLE_LOOKUP_COUNT_CAP = '0';
    try {
        const plain = target({ query: (sql, params, n) => (n === 1 ? page : { rows: [{ total: 4210 }] }) });
        await L.lookup(plain.target, { search: 'a' }, CAPS);
        assert.doesNotMatch(plain.calls[1].sql, /"capped"/);
    } finally {
        delete process.env.TABLE_LOOKUP_COUNT_CAP;
    }
});

test('a count that runs past the deadline answers the page, marked, instead of failing', async () => {
    const t = target({
        query: (sql, params, n) => {
            if (n === 1) return { rows: Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, code: 'A' })) };
            throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
        },
    });
    const r = await L.lookup(t.target, { search: 'a' }, CAPS);
    assert.ok(!r.output.error);
    assert.strictEqual(r.output.returned, 10);
    assert.strictEqual(r.output.total_capped, true);
    assert.ok(r.output.notes.some((n) => /counting all matches took too long/.test(n)));
});

test('a timeout answers query_timeout with the fields, a hint and no values, and the batch stops', async () => {
    for (const err of [Object.assign(new Error('canceling statement due to statement timeout: HACO'), { code: '57014' }),
        Object.assign(new Error('slow'), { name: 'StatementTimeoutError' })]) {
        const t = target({
            query: (sql, params, n) => {
                if (n === 1) return { rows: [{ id: 'r1', code: 'HACO-1' }] };
                throw err;
            },
        });
        const r = await L.lookup(t.target, { lookups: [{ search: 'haco' }, { search: 'b16a' }, { search: 'c' }], filters: [{ field: 'price', op: 'gt', value: 2 }] }, CAPS);
        assert.strictEqual(r.output.code, 'query_timeout');
        assert.deepStrictEqual(r.output.fields, ['price', 'description']);
        assert.match(r.output.hint, /fewer, more distinctive words/);
        assert.strictEqual(r.output.done, 1);
        assert.strictEqual(t.calls.length, 2, 'the third lookup never ran');
        assert.ok(!JSON.stringify({ e: r.output.error, h: r.output.hint }).includes('HACO'), 'no row value in the error');
        assert.ok(!('_fixHint' in r.output));
        assert.strictEqual(r.output.results.length, 1, 'the rows found before the timeout come along');
    }
});

test('any other database error is generic, without the database message', async () => {
    const t = target({ query: () => { throw new Error('relation "prices" does not exist'); } });
    const r = await L.lookup(t.target, { search: 'x' }, CAPS);
    assert.match(r.output.error, /could not be run/);
    assert.ok(!r.output.error.includes('relation'));
});

test('distinct returns the most common values with counts under the same search', async () => {
    const t = target({ query: () => ({ rows: [{ value: 'cable', n: 4 }, { value: 'lamp', n: 2 }] }) });
    const r = await L.lookup(t.target, { distinct: 'category', search: 'haco' }, CAPS);
    assert.deepStrictEqual(r.output.values, [{ value: 'cable', count: 4 }, { value: 'lamp', count: 2 }]);
    assert.strictEqual(r.output.more, false);
    assert.match(t.calls[0].sql, /GROUP BY/);
    assert.match(t.calls[0].sql, /to_tsvector/, 'the search is in the WHERE of the distinct');
});
