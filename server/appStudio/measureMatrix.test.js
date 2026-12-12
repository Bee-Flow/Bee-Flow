'use strict';

/**
 * The matrix of a report screen (PGlite): fields down the side and across the top, every number a
 * measure read of the viewer. Totals are the measure over the rows they cover, a matrix over the
 * cell cap is refused with a sentence and never drawn in part, and a field or measure the viewer may
 * not read is refused as in any measure read.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { MANAGER, MEMBER, OWNER } = require('../testUtils/measureWorld.testkit');
const { withEnv, measureReadDeps, useCachedWorld } = require('../testUtils/reportSwitch.testkit');
const { runMeasureMatrix } = require('./measureMatrix.mts');

const state = useCachedWorld();
const deps = () => measureReadDeps(state.world);
const ctxFor = (who) => ({ model: state.world.model, role: who.role, viewer: who.viewer, app: { id: 'app-1', userId: 'u1' }, ownerScope: 'u1' });
const matrix = (who, read) => runMeasureMatrix(ctxFor(who), { kind: 'measureMatrix', ...read }, { deps: deps() });
const at = (row) => row.at.join('/');

const BY_STATUS_MONTH = { measures: ['revenue'], rows: [{ path: 'status' }], columns: [{ date: 'ordered_on', level: 'month' }] };

test('rows by columns: a cell per row and column, a total beside and below, and a grand total', async () => {
    const m = await matrix(MANAGER, BY_STATUS_MONTH);
    assert.deepEqual(m.rows.map(at), ['open', 'paid']);
    assert.equal(m.columns.length, 2);
    const [jan, feb] = m.columns.map((c) => c.key);
    const open = m.rows[0];
    const paid = m.rows[1];
    assert.equal(open.cells[jan].revenue, 50);
    assert.equal(open.cells[feb], undefined, 'a cell without rows is not invented');
    assert.equal(paid.cells[jan].revenue, 100);
    assert.equal(paid.cells[feb].revenue, 230);
    assert.equal(paid.total.revenue, 330);
    assert.equal(m.columnTotals[jan].revenue, 150);
    assert.equal(m.columnTotals[feb].revenue, 230);
    assert.equal(m.grand.revenue, 380);
    assert.equal(m.cellCount, 4);
    assert.equal(m.rowFields[0].name, 'status');
});

test('a total of a measure that adds up is the sum of the visible cells', async () => {
    const m = await matrix(MANAGER, BY_STATUS_MONTH);
    const sum = (values) => values.reduce((a, b) => a + b, 0);
    for (const row of m.rows) assert.equal(row.total.revenue, sum(Object.values(row.cells).map((c) => c.revenue)));
    for (const key of m.columns.map((c) => c.key)) assert.equal(m.columnTotals[key].revenue, sum(m.rows.map((r) => r.cells[key]?.revenue ?? 0)));
    assert.equal(m.grand.revenue, sum(m.rows.map((r) => r.total.revenue)));
});

test('a total of a measure that does not add up is the measure over its rows', async () => {
    const m = await matrix(MANAGER, { measures: ['margin'], rows: [{ path: 'status' }], columns: [{ date: 'ordered_on', level: 'month' }] });
    // margin = (revenue - cost) / revenue over all orders: (380 - 190) / 380
    assert.equal(m.grand.margin, 0.5);
    const cells = m.rows.flatMap((r) => Object.values(r.cells)).map((c) => c.margin);
    assert.notEqual(cells.reduce((a, b) => a + b, 0), m.grand.margin, 'the grand total is not the sum of the shares in the cells');
});

test('subtotals are the sums of the rows of their group, and appear only when asked for', async () => {
    const plain = await matrix(MANAGER, { measures: ['revenue'], rows: [{ path: 'customer.region' }, { path: 'status' }], columns: [] });
    assert.deepEqual(plain.subtotals, []);
    const m = await matrix(MANAGER, { measures: ['revenue'], rows: [{ path: 'customer.region' }, { path: 'status' }], columns: [], subtotals: true });
    assert.deepEqual(m.rows.map(at), ['north/open', 'north/paid', 'south/paid']);
    assert.deepEqual(m.subtotals.map((s) => [s.level, at(s)]), [[1, 'north'], [1, 'south']]);
    const key = m.columns[0].key;
    for (const sub of m.subtotals) {
        const inside = m.rows.filter((r) => r.at[0] === sub.at[0]);
        assert.equal(sub.cells[key].revenue, inside.reduce((a, r) => a + r.cells[key].revenue, 0));
    }
    assert.equal(m.grand.revenue, 380);
});

test('a matrix over the cell cap is refused with a sentence, not drawn in part', async () => {
    await withEnv({ STUDIO_REPORT_MATRIX_MAX_CELLS: '3' }, async () => {
        await assert.rejects(matrix(MANAGER, BY_STATUS_MONTH), (err) => {
            assert.equal(err.code, 'matrix_too_large');
            assert.match(err.message, /2 rows and 2 columns/);
            assert.match(err.message, /STUDIO_REPORT_MATRIX_MAX_CELLS/);
            return true;
        });
    });
    await withEnv({ STUDIO_REPORT_MATRIX_MAX_CELLS: '4' }, async () => { assert.equal((await matrix(MANAGER, BY_STATUS_MONTH)).cellCount, 4); });
    await withEnv({ STUDIO_REPORT_MATRIX_MAX_CELLS: '0' }, async () => { assert.equal((await matrix(MANAGER, BY_STATUS_MONTH)).cellCount, 4); });
});

test('a viewer reads a matrix under their own access: a related table they may not read gives one empty group, a measure they may not see is left out', async () => {
    const blind = await matrix(MEMBER, { measures: ['revenue'], rows: [{ path: 'customer.region' }], columns: [] });
    assert.deepEqual(blind.rows.map((r) => r.at), [[null]], 'no region of a customer the member may not read reaches them');
    assert.equal(blind.grand.revenue, 380);
    const owner = await matrix(OWNER, { measures: ['salary_total'], rows: [{ path: 'name' }], columns: [] });
    assert.equal(owner.grand.salary_total, 7000);
    const member = await matrix(MEMBER, { measures: ['salary_total'], rows: [{ path: 'name' }], columns: [] });
    assert.deepEqual(member.omitted, ['salary_total']);
    assert.deepEqual(member.measures, []);
});

test('the layout and its fields are checked, and a field name is never put in a statement', async () => {
    await assert.rejects(matrix(MANAGER, { measures: ['revenue'], rows: [], columns: [] }), /at least 1 field in rows/);
    await assert.rejects(matrix(MANAGER, { measures: [], rows: [{ path: 'status' }] }), /names the measures/);
    await assert.rejects(matrix(MANAGER, { measures: ['revenue'], rows: [{ path: 'status' }, { path: 'status' }, { path: 'status' }, { path: 'status' }, { path: 'status' }] }), /at most 4 fields in rows/);
    await assert.rejects(matrix(MANAGER, { measures: ['revenue'], rows: [{ path: 'status"; DROP TABLE orders; --' }] }));
    assert.equal((await matrix(MANAGER, { measures: ['order_count'], rows: [{ path: 'status' }] })).grand.order_count, 4, 'the table is untouched');
});

test('the screen\'s filters follow into every read of the matrix, and one it cannot follow is named', async () => {
    const m = await matrix(MANAGER, { ...BY_STATUS_MONTH, context: [{ name: 'Region', path: 'customer.region', op: 'eq', value: 'north' }] });
    assert.equal(m.grand.revenue, 150);
    assert.deepEqual(m.contextSkipped, []);
});

test('the cache key holds the layout and the viewer scope: the same matrix is served again, another layout or another viewer is not', async () => {
    const cached = { ...deps(), cache: state.cache, dataVersions: async () => ({ orders: 1, staff: 1, customers: 1, countries: 1 }) };
    const ask = (who, read) => runMeasureMatrix(ctxFor(who), { kind: 'measureMatrix', ...read }, { deps: cached });
    const layout = { measures: ['revenue'], rows: [{ path: 'status' }], columns: [{ date: 'ordered_on', level: 'month' }] };
    assert.equal((await ask(MANAGER, layout)).cached, false);
    assert.equal((await ask(MANAGER, layout)).cached, true, 'the same layout for the same viewer is served from the cache');
    assert.equal((await ask(MANAGER, { ...layout, columns: [{ date: 'ordered_on', level: 'quarter' }] })).cached, false, 'another layout is another answer');
    assert.equal((await ask(MEMBER, layout)).cached, false, 'another viewer reads under another predicate: never the manager\'s answer');
});
