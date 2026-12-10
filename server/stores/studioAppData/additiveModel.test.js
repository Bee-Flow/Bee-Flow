/**
 * additiveModel (stores/studioAppData/dataModel.js): what a stage deploy may add
 * while an older release keeps running. The field options `indexed` and
 * `fulltext` only ever build objects next to the table, so a release that turns
 * them on is additive on both engines.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test stores/studioAppData/additiveModel.test.js
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert');

process.env.NODE_ENV = 'test';

const dataModel = require('../../appStudio/dataModel');
const { bindCycleDeps } = require('./cycleDeps');
const { additiveModel } = require('./dataModel');

const TITLE = { id: 'fld_title1', key: 'title', name: 'Title', type: 'text', required: false, unique: false };
const NOTE = { id: 'fld_note01', key: 'note', name: 'Note', type: 'text', required: false, unique: false };
const model = (fields, extra = {}) => ({
    modelVersion: 1,
    tables: [{ id: 'tbl_items1', key: 'items', name: 'Items', fields, access: { default: 'app', roles: {}, rowFilters: {} }, ...extra }],
    roles: [], roleMapping: { default: 'app', byGroup: {} },
});

/** additiveModel with the planner fixed on one dialect (the store plans for the engine the process runs). */
function additiveOn(dialect, current, next) {
    bindCycleDeps({
        dataModel: { ...dataModel, planMigration: (a, b, opts = {}) => dataModel.planMigration(a, b, { ...opts, dialect }) },
        studioAppDbStore: null, studioAppStore: null,
    });
    return additiveModel(current, next);
}

for (const dialect of ['sqlite', 'pg']) {
    test(`${dialect}: turning on indexed and fulltext, and a new table index, is additive`, () => {
        const current = model([TITLE, NOTE]);
        const next = model([{ ...TITLE, indexed: true, fulltext: true }, NOTE], { indexes: [{ fields: [TITLE.id, NOTE.id] }] });
        const out = additiveOn(dialect, current, next);
        assert.strictEqual(out.invalid, null);
        assert.ok(out.plan.length >= 3, out.plan.join('\n'));
        assert.deepStrictEqual(out.refused, []);
    });

    test(`${dialect}: turning them off again is not`, () => {
        const current = model([{ ...TITLE, indexed: true, fulltext: true }, NOTE]);
        const out = additiveOn(dialect, current, model([TITLE, NOTE]));
        assert.ok(out.refused.length >= 2, out.plan.join('\n'));
        assert.ok(out.refused.every((s) => /^DROP /.test(s)));
    });
}

test('pg: a foreign key between two new tables is additive', () => {
    const parent = { ...model([TITLE]).tables[0], id: 'tbl_parents', key: 'parents' };
    const child = model([{ ...NOTE, type: 'relation', relation: { table: parent.id } }]);
    const next = { ...child, tables: [...child.tables, parent] };

    const out = additiveOn('pg', { ...next, tables: [] }, next);
    assert.strictEqual(out.invalid, null);
    assert.deepStrictEqual(out.refused, []);
    assert.match(out.plan.at(-1), /FOREIGN KEY \("note"\) REFERENCES "parents"\(id\)/);
});

test('a statement that only looks like a word-search build is refused', () => {
    const current = model([TITLE]);
    const stray = [
        'DELETE FROM "items"',
        'INSERT INTO "items"(id, body) SELECT 1, 2',
        'CREATE TRIGGER IF NOT EXISTS "mine" AFTER INSERT ON "items" BEGIN DELETE FROM "items"; END',
        'CREATE VIRTUAL TABLE IF NOT EXISTS "items2" USING fts5(body)',
    ];
    bindCycleDeps({
        dataModel: { ...dataModel, planMigration: () => ({ statements: stray, newTableForeignKeys: new Set() }) },
        studioAppDbStore: null, studioAppStore: null,
    });
    assert.deepStrictEqual(additiveModel(current, current).refused, stray);
});
