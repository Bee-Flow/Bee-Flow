/**
 * The table, the sample values and the model answer the tests of the rule proposal share
 * (derivePropose.test.js for the pure parts, usecases/studioDerivePropose.test.js for the whole
 * request).
 */

'use strict';

const SUPPLIERS = { id: 'tbl_sup00001', key: 'suppliers', fields: [{ key: 'name', type: 'text' }] };
const TABLE = {
    id: 'tbl_prc00001', key: 'prices', name: 'Price list',
    fields: [
        { key: 'code', name: 'Code', type: 'text' },
        { key: 'description', name: 'Description', type: 'text' },
        { key: 'supplier', name: 'Supplier', type: 'text' },
        { key: 'speeds', name: 'Speeds', type: 'number', subtype: 'integer' },
        { key: 'ebike', name: 'Electric', type: 'bool' },
        { key: 'price', name: 'Price', type: 'number' },
        { key: 'supplier_ref', name: 'Supplier link', type: 'relation', relation: { table: SUPPLIERS.id } },
    ],
};
const MODEL = { tables: [SUPPLIERS, TABLE], connectors: [] };
const app = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1' };
const ctx = { app, model: MODEL, table: TABLE };
const VALUES = ['BIKE 11SPD 2L EBIKE', 'BIKE 4SPD 1L', 'TYRE T35 FOLDING', 'BELL 55MM BRASS'];

const ANSWER = {
    fields: [{ key: 'Lights', name: 'Lights', type: 'number' }, { key: 'category', name: 'Category', type: 'colour' }],
    rules: [
        { target: 'speeds', kind: 'regex', patterns: ['\\b(\\d+)\\s?SPD\\b'] },
        { target: 'lights', kind: 'regex', patterns: ['\\b(\\d)L\\b'], group: 1, pick: 'first' },
        { target: 'category', kind: 'keywords', cases: [{ value: 'bike', patterns: ['\\bBIKE\\b'] }, { value: 'tyre', patterns: ['\\bTYRE\\b'] }], otherwise: 'other' },
        { target: 'ebike', kind: 'keywords', cases: [{ value: 'true', patterns: ['\\bEBIKE\\b'] }], otherwise: 'false' },
        { target: 'speeds', kind: 'regex', patterns: ['(\\d+)\\s?SPEED'] },
    ],
};

module.exports = { SUPPLIERS, TABLE, MODEL, app, ctx, VALUES, ANSWER };
