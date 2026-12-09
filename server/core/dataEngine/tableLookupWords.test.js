/**
 * The word feedback of an empty search (tableLookupWords.mts) without a database:
 * what it reads, how much, and what the note says. The same on the real engines
 * is in tableLookupWords.engines.test.js. Also the note of an answer that holds
 * only part of the matching rows (tableLookup.mts partNote).
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/tableLookupWords.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const L = require('./tableLookup.mts');
const W = require('./tableLookupWords.mts');

const ITEMS = {
    id: 'tbl_items',
    key: 'items',
    fields: [
        { id: 'fld_desc', key: 'description', type: 'text', fulltext: true },
        { id: 'fld_price', key: 'price', type: 'number' },
    ],
};
const CAPS = L.stepLookupCaps();
const TIMEOUT = () => Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });

/** A target whose reads answer by kind: the lookup's own read (empty), a count, or a sample. */
function target({ count = () => 0, sample = () => [] } = {}) {
    const calls = [];
    return {
        calls,
        target: {
            table: { id: ITEMS.id, name: 'Items' },
            tableMeta: ITEMS,
            accessFilter: { where: '1=1', params: [] },
            dialect: 'pg',
            columns: ['description', 'price'],
            query: async (sql, params) => {
                const text = JSON.stringify(params);
                if (sql.includes('COUNT(*)')) { calls.push({ kind: 'count', sql, params }); return { rows: [{ total: count(text) }] }; }
                if (params.at(-1) === W.SAMPLE_ROWS + 1) { calls.push({ kind: 'sample', sql, params }); return { rows: sample(text) }; }
                calls.push({ kind: 'read', sql, params });
                return { rows: [] };
            },
        },
    };
}

const noteOf = (output) => (output.notes || []).find((n) => n.includes('No row holds all of the words'));
const torvelRows = Array.from({ length: 30 }, (_, i) => ({
    description: i % 2 ? `TORVEL 5RB${i} CIRCUIT BREAKER 16 A` : `TORVEL 7QX${i} LOAD DISCONNECTOR VOOR 7QX IU 25 A`,
}));

test('an empty two-word search: a count per word and one sample of the word that matches', async () => {
    const t = target({
        count: (p) => (p.includes('torvel') ? 3012 : 0),
        sample: (p) => (p.includes('torvel') ? torvelRows : []),
    });
    const { output } = await L.lookup(t.target, { search: 'TORVEL LASTSTROOMSCHEIDER' }, CAPS);
    assert.deepStrictEqual(t.calls.map((c) => c.kind), ['read', 'count', 'count', 'sample']);
    assert.match(t.calls[3].sql, /"description"/);
    assert.doesNotMatch(t.calls[3].sql, /"price"/, 'the sample reads only the searched columns');
    const note = noteOf(output);
    assert.strictEqual(note, 'No row holds all of the words. Alone: "torvel" 3,012 rows, "laststroomscheider" 0. '
        + 'Words that often occur in rows with "torvel": LOAD (15), DISCONNECTOR (15), 7QX (15), CIRCUIT (15), BREAKER (15). '
        + 'The table may use other words, abbreviations or another language: search again with words from this list.');
});

test('a one-word search, or a search that found rows, reads nothing more', async () => {
    const one = target();
    await L.lookup(one.target, { search: 'TORVEL' }, CAPS);
    assert.deepStrictEqual(one.calls.map((c) => c.kind), ['read']);
});

test('at most five words are counted and at most two sampled, best first', async () => {
    const counts = { alpha: 5, bravo: 50, corvo: 500, delta: 0, echo: 7 };
    const t = target({
        count: (p) => Object.entries(counts).find(([w]) => p.includes(w))?.[1] ?? 0,
        sample: () => torvelRows,
    });
    const { output } = await L.lookup(t.target, { search: 'alpha bravo corvo delta echo foxtrot golf' }, CAPS);
    const kinds = t.calls.map((c) => c.kind);
    assert.strictEqual(kinds.filter((k) => k === 'count').length, 5);
    assert.strictEqual(kinds.filter((k) => k === 'sample').length, 2);
    assert.ok(JSON.stringify(t.calls.filter((c) => c.kind === 'sample')[0].params).includes('corvo'), 'the word with most rows first');
    const note = noteOf(output);
    assert.match(note, /rows with "corvo": .*rows with "bravo": /);
    assert.ok(!note.includes('foxtrot'));
});

test('a count that stops at the cap is "at least", one past the deadline is said so, and neither fails the lookup', async () => {
    process.env.TABLE_LOOKUP_COUNT_CAP = '1000';
    try {
        const t = target({
            count: (p) => { if (p.includes('vantro')) throw TIMEOUT(); return p.includes('torvel') ? 1001 : 0; },
            sample: (p) => { if (p.includes('vantro')) throw TIMEOUT(); return torvelRows; },
        });
        const { output } = await L.lookup(t.target, { search: 'torvel vantro' }, CAPS);
        assert.ok(!output.error);
        const note = noteOf(output);
        assert.match(note, /Alone: "torvel" at least 1,000 rows, "vantro" too many rows to count in time\./);
        assert.match(note, /rows with "torvel": /);
        assert.ok(!note.includes('rows with "vantro"'), 'a sample past the deadline adds nothing');
    } finally {
        delete process.env.TABLE_LOOKUP_COUNT_CAP;
    }
});

test('no word matches alone: the note says so without a list', async () => {
    const t = target();
    const { output } = await L.lookup(t.target, { search: 'lastscheider vantroachtig' }, CAPS);
    assert.deepStrictEqual(t.calls.map((c) => c.kind), ['read', 'count', 'count']);
    assert.match(noteOf(output), /Alone: "lastscheider" 0, "vantroachtig" 0\. The table may use other words, abbreviations or another language: search again with other words, or call find_values\.$/);
});

test('in a batch only the first three empty lookups get feedback, each named', async () => {
    const t = target({ count: () => 1, sample: () => [] });
    const lookups = ['aa bb', 'cc dd', 'ee ff', 'gg hh', 'ii jj'].map((search) => ({ search }));
    const { output } = await L.lookup(t.target, { lookups }, CAPS);
    assert.strictEqual(t.calls.filter((c) => c.kind === 'count').length, 6);
    const notes = output.notes.filter((n) => n.includes('No row holds all'));
    assert.deepStrictEqual(notes.map((n) => n.slice(0, 9)), ['lookup 0:', 'lookup 1:', 'lookup 2:']);
});

test('an answer with fewer rows than match says how many of how many, and to sort or narrow', async () => {
    const page = { rows: Array.from({ length: 11 }, (_, i) => ({ id: `r${i}`, description: `VANTRO CABLE 5G1.5 ${i}` })) };
    const calls = [];
    const t = {
        table: { id: ITEMS.id, name: 'Items' }, tableMeta: ITEMS, accessFilter: { where: '1=1', params: [] }, dialect: 'pg',
        columns: ['description', 'price'],
        query: async (sql) => { calls.push(sql); return sql.includes('COUNT(*)') ? { rows: [{ total: 339 }] } : page; },
    };
    const { output } = await L.lookup(t, { search: 'vantro cable' }, L.chatLookupCaps());
    assert.strictEqual(output.returned, 10);
    assert.ok(output.notes.some((n) => n.startsWith('These are 10 of 339 matching rows; do not present them as all of them. For the cheapest, largest or newest, sort on that column')), output.notes.join('|'));

    const all = { ...t, query: async () => ({ rows: page.rows.slice(0, 4) }) };
    const whole = await L.lookup(all, { search: 'vantro cable' }, L.chatLookupCaps());
    assert.ok(!(whole.output.notes || []).some((n) => n.startsWith('These are')), 'an answer with every matching row has no such note');

    const batch = { ...t, query: async (sql) => (sql.includes('COUNT(*)') ? { rows: [{ total: 40 }] } : page) };
    const b = await L.lookup(batch, { lookups: [{ search: 'vantro' }, { search: 'torvel' }] }, L.chatLookupCaps());
    assert.ok(b.output.notes.some((n) => n.startsWith('Lookup(s) 0, 1 hold only part of their matching rows')), b.output.notes.join('|'));
});

test('commonWords counts per row and leaves out search words, numbers, short and stop words', () => {
    const rows = [
        { a: 'TORVEL LOAD LOAD LOAD 16 A de', b: 'load disconnector 230V' },
        { a: 'TORVEL LOAD', b: 'van der Schalter' },
        { a: 42, b: null },
    ];
    assert.deepStrictEqual(W.commonWords(rows, ['a', 'b'], ['torv']), [
        { word: 'LOAD', rows: 2 }, { word: 'disconnector', rows: 1 }, { word: '230V', rows: 1 }, { word: 'Schalter', rows: 1 },
    ]);
    const many = Array.from({ length: 6 }, (_, i) => ({ a: `LOAD CODE${i}` }));
    assert.deepStrictEqual(W.commonWords(many, ['a'], []), [{ word: 'LOAD', rows: 6 }], 'in a larger sample a word of one row is left out');
});
