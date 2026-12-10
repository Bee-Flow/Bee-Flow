/**
 * `distinct` answers in the table lookup core (tableLookup.mts) keep to the same
 * limits as row answers: each value is cut at MAX_CELL_CHARS, and the answer as a
 * whole stays within `caps.maxChars` by dropping values from the end, saying so.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/tableLookup.distinctBudget.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const L = require('./tableLookup.mts');

const NOTES = {
    id: 'tbl_notes',
    key: 'notes',
    fields: [{ id: 'fld_note', key: 'note', type: 'richtext' }],
};

function target(values) {
    return {
        table: { id: 'tbl_notes', name: 'Notes' },
        tableMeta: NOTES,
        accessFilter: { where: '1=1', params: [] },
        dialect: 'pg',
        columns: ['note'],
        query: async () => ({ rows: values.map((value, i) => ({ value, n: values.length - i })) }),
    };
}

const long = (c) => c.repeat(2000);

test('each distinct value is cut at MAX_CELL_CHARS', async () => {
    const r = await L.lookup(target([long('a'), { nested: long('b') }]), { distinct: 'note' }, L.chatLookupCaps());
    assert.ok(Array.isArray(r.output.values));
    for (const v of r.output.values) {
        assert.strictEqual(typeof v.value, 'string');
        assert.ok(v.value.length <= L.MAX_CELL_CHARS + 1, `value of ${v.value.length} chars`);
        assert.ok(v.value.endsWith('…'));
    }
});

test('a distinct answer stays within the character budget and says what it left out', async () => {
    const values = Array.from({ length: 30 }, (_, i) => `${i}-${long('x')}`);
    const caps = { ...L.chatLookupCaps(), maxChars: 2000 };
    const r = await L.lookup(target(values), { distinct: 'note' }, caps);
    assert.ok(JSON.stringify(r.output.values).length <= caps.maxChars);
    assert.ok(r.output.values.length > 0, 'keeps what fits');
    assert.strictEqual(r.output.cut, true);
    assert.strictEqual(r.output.dropped, 30 - r.output.values.length);
    assert.ok(r.output.notes.some((n) => /left out/.test(n)));
    // The most common values are the ones kept.
    assert.match(r.output.values[0].value, /^0-/);
});

test('a small distinct answer is unchanged', async () => {
    const r = await L.lookup(target(['red', 'blue', null, 7]), { distinct: 'note' }, L.chatLookupCaps());
    assert.deepStrictEqual(r.output.values.map((v) => v.value), ['red', 'blue', null, 7]);
    assert.strictEqual(r.output.cut, undefined);
    assert.strictEqual(r.output.notes, undefined);
});
