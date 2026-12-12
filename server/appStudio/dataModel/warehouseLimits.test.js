'use strict';

/**
 * The local limits of a model with warehouse words (warehouseLimits.mts): raw tables, fields of a
 * raw table, sources and the size of the model, each refused with a sentence that names its env
 * value, on a save and so on an import (an import stores its model through the same save) of a
 * model an installation with higher limits wrote. A model without warehouse words is not counted.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/dataModel/warehouseLimits.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const dm = require('../dataModel');
const { withEnv } = require('../warehouse/warehouseApp.testkit');

const field = (i) => ({ id: `fld_f${String(i).padStart(5, '0')}`, key: `f${i}`, name: `F${i}`, type: 'text' });
const table = (n, fields, layer) => ({ id: `tbl_t${String(n).padStart(5, '0')}`, key: `t${n}`, name: `T${n}`, ...(layer ? { layer } : {}), fields: Array.from({ length: fields }, (_x, i) => field(i)) });
const source = (n) => ({ id: `conn_s${String(n).padStart(4, '0')}`, name: `S${n}`, kind: 'rest', url: 'https://api.example.test/x', load: { target: `tbl_t${String(n).padStart(5, '0')}`, strategy: 'full', key: ['f0'] } });
const errorsOf = (model) => dm.validateDataModel(dm.canonicalizeDataModel(model).model).errors;

test('a raw table may have more fields than an app table, up to STUDIO_WH_MAX_FIELDS_PER_RAW_TABLE', async () => {
    assert.deepEqual(errorsOf({ tables: [table(1, 150, 'raw')] }), []);
    assert.ok(errorsOf({ tables: [table(1, 150)] }).some((e) => /too many fields: 150 > 100/.test(e)), 'an app table keeps its own cap');
    await withEnv({ STUDIO_WH_MAX_FIELDS_PER_RAW_TABLE: '120' }, () => {
        assert.deepEqual(errorsOf({ tables: [table(1, 150, 'raw')] }), [
            'the raw table "t1" has 150 fields; this installation allows 120 per raw table (STUDIO_WH_MAX_FIELDS_PER_RAW_TABLE)',
        ]);
    });
});

test('the measured default: a model at the table, field and source limits fits under STUDIO_WH_MAX_DATA_MODEL_BYTES', () => {
    // docs/docs/studio/apps-warehouse.md, "Measured: the size of a data model": 100 raw tables of
    // 300 fields and 20 sources take about 3.4 MiB of canonical JSON, under the 4 MiB default; the
    // largest model of the compatibility corpus takes 17 KB.
    const { warehouseLimits } = require('./warehouseLimits.mts');
    const limits = warehouseLimits();
    const tables = Array.from({ length: limits.maxTables }, (_x, i) => table(i + 1, limits.maxFieldsPerRawTable, 'raw'));
    const model = dm.canonicalizeDataModel({ modelVersion: 2, tables, connectors: tables.slice(0, limits.maxLoadSources).map((_t, i) => source(i + 1)) }).model;
    const bytes = Buffer.byteLength(JSON.stringify(model), 'utf8');
    assert.ok(bytes < limits.maxModelBytes, `${bytes} bytes at every other limit; the default allows ${limits.maxModelBytes}`);
    assert.ok(bytes > limits.maxModelBytes / 4, 'the default is not far above what the other limits allow');
});

test('raw tables and sources count against their own limits, not the app\'s 50 tables', async () => {
    const tables = Array.from({ length: 60 }, (_x, i) => table(i + 1, 2, 'raw'));
    const conns = tables.slice(0, 5).map((_t, i) => source(i + 1));
    assert.deepEqual(errorsOf({ tables, connectors: conns }), []);
    await withEnv({ STUDIO_WH_MAX_TABLES: '40', STUDIO_WH_MAX_LOAD_SOURCES: '3' }, () => {
        assert.deepEqual(errorsOf({ tables, connectors: conns }), [
            'the model has 60 raw tables; this installation allows 40 (STUDIO_WH_MAX_TABLES)',
            'the model has 5 sources that load raw tables; this installation allows 3 (STUDIO_WH_MAX_LOAD_SOURCES)',
        ]);
    });
    await withEnv({ STUDIO_WH_MAX_TABLES: '0', STUDIO_WH_MAX_LOAD_SOURCES: '0' }, () => {
        assert.deepEqual(errorsOf({ tables, connectors: conns }), [], '0 is no limit');
    });
});

test('a model above STUDIO_WH_MAX_DATA_MODEL_BYTES is refused on a save, the path an import takes too', async () => {
    const model = dm.canonicalizeDataModel({ tables: [table(1, 40, 'raw')] }).model;
    await withEnv({ STUDIO_WH_MAX_DATA_MODEL_BYTES: '2000' }, async () => {
        assert.match(errorsOf(model).join('\n'), /the data model takes \d+ bytes; this installation allows 2000 \(STUDIO_WH_MAX_DATA_MODEL_BYTES\)/);
        assert.deepEqual(errorsOf({ tables: [table(1, 40)] }), [], 'a model without warehouse words is not counted');
        const { makeDataModelSaver } = require('../../stores/studioAppData/dataModel');
        require('../../stores/studioAppData/cycleDeps').bindCycleDeps({ dataModel: dm, studioAppDbStore: null, studioAppStore: null });
        const { saveDataModel } = makeDataModelSaver({
            getClient: async () => { throw new Error('no transaction expected'); },
            applyMigration: async () => { throw new Error('no migration expected'); },
            isPg: () => true,
            recountRows: async () => { throw new Error('no recount expected'); },
        });
        const res = await saveDataModel('app-1', 'owner-1', model);
        assert.equal(res.ok, false);
        assert.ok(res.errors.some((e) => /STUDIO_WH_MAX_DATA_MODEL_BYTES/.test(e)), JSON.stringify(res.errors));
    });
});
