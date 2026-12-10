/**
 * An aggregate whose answer is a real 0 (a sum, min or max over rows that matched) is an
 * answer, not "nothing matched": it is not tried again without case and gets no
 * nearest-values note. Only a filter that matched no row is. On both engines.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test core/dataEngine/tableLookup.aggregateZero.engines.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');

const qc = require('./queryCompiler');
const L = require('./tableLookup.mts');
const { ddlForTable } = require('./dataModel/ddl');
const { APP_ENGINES } = require('../../testUtils/appEngines');

const STOCK = {
    id: 'tbl_stock1', key: 'stock', name: 'Stock',
    fields: [
        { id: 'fld_brand', key: 'brand', type: 'text' },
        { id: 'fld_qty', key: 'qty', type: 'number' },
    ],
};
const ALL = { where: '1=1', params: [] };
const CAPS = L.chatLookupCaps();

async function seed(engine) {
    await engine.exec(ddlForTable(STOCK, { dialect: engine.dialect }));
    const rows = [['s1', 'Torvel', 0], ['s2', 'TORVEL', 5], ['s3', 'VANTRO', 3]];
    for (const [id, brand, qty] of rows) {
        const c = qc.compileInsert(STOCK, { brand, qty }, { createdBy: 'u1', orgId: 'o1', dialect: engine.dialect, id });
        await engine.query(c.sql, c.params);
    }
}

const targetFor = (engine) => ({
    table: { id: STOCK.id, name: 'Stock' }, tableMeta: STOCK, accessFilter: ALL, dialect: engine.dialect,
    columns: ['brand', 'qty'], query: (sql, params) => engine.query(sql, params),
});

for (const [name, make] of APP_ENGINES) {
    test(`${name}: a 0 from rows that matched is the answer`, async () => {
        const engine = make();
        try {
            await seed(engine);
            const target = targetFor(engine);
            const ask = (fn) => L.lookup(target, { filters: [{ field: 'brand', op: 'eq', value: 'Torvel' }], aggregate: { op: fn, field: 'qty' } }, CAPS);
            for (const fn of ['sum', 'max', 'min', 'avg']) {
                const { output } = await ask(fn);
                assert.strictEqual(Number(output.aggregate.value), 0, `${fn} over the one exact row`);
                assert.ok(!output.notes, `${fn}: no retry and no note, got ${JSON.stringify(output.notes)}`);
            }
            const none = await L.lookup(target, { filters: [{ field: 'brand', op: 'eq', value: 'MERLOK' }], aggregate: { op: 'sum', field: 'qty' } }, CAPS);
            assert.strictEqual(none.output.aggregate.value, null);
            assert.ok(none.output.notes.some((n) => /No row matched/.test(n)), 'a filter that matched no row still says so');
            const count = await L.lookup(target, { filters: [{ field: 'brand', op: 'eq', value: 'vantro' }], aggregate: { op: 'count' } }, CAPS);
            assert.strictEqual(Number(count.output.aggregate.value), 1, 'a count of 0 is still tried without case');
        } finally {
            await engine.close();
        }
    });
}
