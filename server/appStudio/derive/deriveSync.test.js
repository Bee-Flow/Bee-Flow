'use strict';

/**
 * deriveSync.mts without a database: what a write gets when a code rule finds no sandbox slot,
 * and what the nesting guard does.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/derive/deriveSync.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { deriveForCreate, openWriteDerive, hasWriteDerive, _atDeriveDepthForTests } = require('./deriveSync.mts');

const app = { id: 'app-dsu', userId: 'owner-1', organizationId: 'org-1' };
const TABLE = {
    id: 'tbl_dsuprod1', key: 'products', name: 'Products',
    fields: [
        { id: 'fld_dsudesc1', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_dsuspd01', key: 'speeds', name: 'Speeds', type: 'integer' },
        { id: 'fld_dsubrnd1', key: 'brand', name: 'Brand', type: 'text' },
    ],
    derive: [
        { id: 'dr_dsuspeed', kind: 'regex', from: 'description', target: 'speeds', patterns: ['(\\d+)SPD'] },
        { id: 'dr_dsucode1', kind: 'code', targets: ['brand'], code: 'function derive(row) { return { brand: row.description.split(" ")[0] }; }' },
    ],
};
const MODEL = { modelVersion: 1, tables: [TABLE] };

test('a table without rules opens nothing', () => {
    assert.equal(hasWriteDerive({ fields: [] }), false);
    assert.equal(openWriteDerive({ app, model: { tables: [] }, table: { id: 'tbl_x', fields: [] } }).active, false);
});

test('a code rule without a sandbox slot leaves its targets alone and marks the table stale; the other rules still run', async () => {
    const marks = [];
    const noSlot = async () => { throw Object.assign(new Error('no free slot'), { code: 'sandbox_busy' }); };
    const out = await deriveForCreate({ app, model: MODEL, table: TABLE }, [{ description: 'TORVEL BIKE 11SPD' }], {
        session: { openCode: noSlot },
        markStale: async (appId, tableId, reason) => { marks.push([appId, tableId, reason]); },
    });
    assert.equal(Number(out.values[0].speeds), 11);
    assert.equal(out.values[0].brand ?? null, null, 'the code rule wrote nothing');
    assert.deepEqual(marks, [['app-dsu', 'tbl_dsuprod1', 'sync']]);
});

test('a write nested deeper than STUDIO_DERIVE_SYNC_DEPTH is not derived and marks its table; a user write always is', async () => {
    const before = process.env.STUDIO_DERIVE_SYNC_DEPTH;
    process.env.STUDIO_DERIVE_SYNC_DEPTH = '0';
    try {
        const marks = [];
        const deps = { markStale: async (appId, tableId) => { marks.push([appId, tableId]); } };
        const top = await deriveForCreate({ app, model: MODEL, table: TABLE }, [{ description: 'VANTRO BIKE 9SPD' }], deps);
        assert.equal(Number(top.values[0].speeds), 9, '0 only stops writes that rules make');
        const nested = await _atDeriveDepthForTests(1, () => deriveForCreate({ app, model: MODEL, table: TABLE }, [{ description: 'VANTRO BIKE 9SPD' }], deps));
        assert.equal(nested.values[0].speeds, undefined);
        assert.deepEqual(marks, [['app-dsu', 'tbl_dsuprod1']]);
    } finally {
        if (before === undefined) delete process.env.STUDIO_DERIVE_SYNC_DEPTH;
        else process.env.STUDIO_DERIVE_SYNC_DEPTH = before;
    }
});
