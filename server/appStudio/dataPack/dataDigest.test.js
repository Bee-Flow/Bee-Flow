'use strict';
/**
 * The digest of the data model (dataDigest.mts): byte-identical for an unchanged model (and for a
 * refresh that moves a row count a little), different once a column is added; short handles, the
 * personal marks, no value of any row, no filter value and no formula; compact when large.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/dataPack/dataDigest.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { renderDataDigest, roundedRows, DIGEST_MAX_CHARS } = require('./dataDigest.mts');
const { clientDeskDraft, wideModel } = require('./dataPack.testkit');

test('the digest is stable for an unchanged model and changes when a column is added', () => {
    const a = renderDataDigest(clientDeskDraft());
    assert.equal(renderDataDigest(clientDeskDraft()), a, 'the same bytes for the same model');
    // A refresh that moves the row counts a little leaves it byte-identical.
    assert.equal(renderDataDigest(clientDeskDraft({ tbl_inv: 8433, tbl_cus: 1038, tbl_pay: 12_190, tbl_raw: 8433 })), a);
    const grown = clientDeskDraft();
    grown.dataModel.tables[1].fields.push({ id: 'fld_iban', key: 'iban', name: 'IBAN', type: 'text' });
    const b = renderDataDigest(grown);
    assert.notEqual(b, a);
    assert.match(b, /c6 iban:text/);
    // A new measure changes it too.
    const measured = clientDeskDraft();
    measured.dataModel.measures.push({ id: 'msr_n', key: 'orders', name: 'Orders', table: 'tbl_inv', agg: { fn: 'count' } });
    assert.match(renderDataDigest(measured), /m3 Orders \[orders\] · count t1/);
});

test('handles, ids, keys, links, measures and the personal marks; no row value, filter value or formula', () => {
    const d = renderDataDigest(clientDeskDraft());
    assert.match(d, /^DATA MODEL/);
    assert.match(d, /t1 Invoices \[tbl_inv · invoices\] · model · ~8\.4k rows · 4 steps · from t4/);
    assert.match(d, /c1 invoice_no:text key/);
    assert.match(d, /c4 contact_name:text P/);
    assert.match(d, /c5 email:email P/);
    assert.match(d, /t4 Invoices file \[tbl_raw · raw_invoices\] · raw · ~8\.4k rows · from source Bookkeeping export/);
    assert.match(d, /l1 t3\.c3 → t1/);
    assert.match(d, /m1 Revenue \[revenue\] · sum t1\.c7 · date t1\.c2/);
    assert.match(d, /calendar Europe\/Amsterdam/);
    assert.equal(d.includes('draft'), false, 'a filter value of a step');
    assert.equal(d.includes('vat_rate)'), false, 'a formula of a step');
    assert.ok(d.length <= DIGEST_MAX_CHARS);
});

test('a model too large for the cap keeps one line per table and says where the columns are', () => {
    const d = renderDataDigest({ dataModel: wideModel(300), rowCounts: {} });
    assert.ok(d.length <= DIGEST_MAX_CHARS, `${d.length} characters`);
    assert.match(d, /t5 Wide export \[tbl_wide · wide\] · model · 1 step · from t4 · 300 columns/);
    assert.match(d, /app_get_data_model \{ view: "object"/);
    assert.equal(d.includes('measure_001'), false);
    // Very many tables: cut, with what was left out.
    const many = wideModel(1);
    for (let i = 0; i < 400; i++) many.tables.push({ id: `tbl_x${i}`, key: `x${i}`, name: `Extra ${i}`, fields: [] });
    const cut = renderDataDigest({ dataModel: many });
    assert.ok(cut.length <= DIGEST_MAX_CHARS, `${cut.length} characters`);
    assert.match(cut, /\+\d+ more lines: app_get_data_model \{ view: "overview" \}$/);
});

test('row counts are rounded so a small refresh does not move them', () => {
    assert.equal(roundedRows(48), '48 rows');
    assert.equal(roundedRows(312), '~310 rows');
    assert.equal(roundedRows(8412), '~8.4k rows');
    assert.equal(roundedRows(1040), '~1k rows');
    assert.equal(roundedRows(6_200_000), '~6.2M rows');
    assert.equal(roundedRows(undefined), null);
});
