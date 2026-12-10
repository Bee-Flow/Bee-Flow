/**
 * The preview's dry run (mailboxFileImportWrite.mts dryRunCounts) closes the derive session it
 * opened, also when the dry run fails halfway: a code rule's sandbox session holds a slot and an
 * isolate until it is closed.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/mailboxFileImportWrite.dryRunClose.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');

const { dryRunCounts } = require('./mailboxFileImportWrite.mts');
const { readerFor } = require('./mailboxFileImportRead.mts');

const app = { id: 'app-drc', userId: 'owner-1', organizationId: 'org-1' };
const CODE = { id: 'dr_code0001', kind: 'code', targets: ['brand'], code: 'function derive(row) { return { brand: "x" }; }' };
const TABLE = {
    id: 'tbl_drc00001', key: 'rows', name: 'Rows', derive: [CODE],
    fields: [
        { id: 'fld_drccode1', key: 'code', name: 'Code', type: 'text' },
        { id: 'fld_drcdesc1', key: 'description', name: 'Description', type: 'text' },
        { id: 'fld_drcbrnd1', key: 'brand', name: 'Brand', type: 'text' },
    ],
};
const MODEL = { modelVersion: 1, tables: [TABLE] };
const fi = { tableId: TABLE.id, matchOn: ['code'] };
const target = { app, model: MODEL, connectorId: 'conn_drc001', table: TABLE, fi, file: 'list.csv', ref: null };

test('a dry run that fails after the code rules opened their session still closes it', async () => {
    let opened = 0;
    let closed = 0;
    const openDeriveCode = async () => {
        opened += 1;
        return { run: async (inputs) => inputs.rows.map(() => ({ brand: 'x' })), close: () => { closed += 1; }, rebuilds: () => 0 };
    };
    const deps = {
        openDeriveCode,
        importLog: null,
        upsertRows: async () => { throw new Error('the key lookup timed out'); },
    };
    const buffer = Buffer.from(['Code;Description', 'A;one', 'B;two'].join('\n'));
    await assert.rejects(() => dryRunCounts(readerFor(buffer, 'csv', fi, { maxInflated: 0 }), target, deps), /timed out/);
    assert.equal(opened, 1, 'the code rule ran, so its session was opened');
    assert.equal(closed, 1, 'and it was closed');
});
