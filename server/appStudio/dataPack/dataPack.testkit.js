/**
 * A small data model for the data pack's tests: a raw table loaded from a file source, a model
 * table made from it by four steps, two app tables (one with personal columns and a link), two
 * measures and a calendar. `wideTable(n)` adds a model table with n columns.
 */

'use strict';

const field = (key, type, extra = {}) => ({ id: `fld_${key}`, key, name: key.replace(/_/g, ' '), type, ...extra });

function clientDesk() {
    return {
        tables: [
            {
                id: 'tbl_inv', key: 'invoices', name: 'Invoices', layer: 'model',
                recipe: {
                    steps: [
                        { from: 'tbl_raw' },
                        { filter: { filters: [{ field: 'status', op: 'neq', value: 'draft' }] } },
                        { derive: { amount_excl: 'amount / (1 + vat_rate)' } },
                        { join: { table: 'tbl_cus', on: [['customer_no', 'customer_no']], cardinality: 'many_to_one' } },
                    ],
                },
                fields: [
                    field('invoice_no', 'text', { unique: true }), field('invoice_date', 'date'), field('customer_no', 'text'),
                    field('status', 'select', { options: ['open', 'paid', 'late'] }), field('amount', 'number'), field('vat_rate', 'number'),
                    field('amount_excl', 'number'),
                ],
            },
            {
                id: 'tbl_cus', key: 'customers', name: 'Customers',
                subjectFields: ['contact_name', 'email'],
                fields: [
                    field('customer_no', 'text', { unique: true }), field('company', 'text'), field('region', 'select', { options: ['N', 'E', 'S', 'W', 'C'] }),
                    field('contact_name', 'text'), field('email', 'email'),
                ],
            },
            {
                id: 'tbl_pay', key: 'payments', name: 'Payments',
                fields: [field('paid_on', 'date'), field('amount', 'number'), field('invoice', 'relation', { relation: { table: 'tbl_inv' } })],
            },
            {
                id: 'tbl_raw', key: 'raw_invoices', name: 'Invoices file', layer: 'raw',
                fields: [field('invoice_no', 'text'), field('invoice_date', 'date'), field('customer_no', 'text'), field('status', 'text'), field('amount', 'number'), field('vat_rate', 'number')],
            },
        ],
        connectors: [{ id: 'conn_file', name: 'Bookkeeping export', kind: 'file', load: { target: 'tbl_raw', key: 'invoice_no', strategy: 'full' } }],
        measures: [
            { id: 'msr_rev', key: 'revenue', name: 'Revenue', table: 'tbl_inv', agg: { fn: 'sum', field: 'amount_excl' }, dateField: 'invoice_date' },
            { id: 'msr_aov', key: 'aov', name: 'Average order value', calc: 'revenue / orders' },
        ],
        calendar: { timeZone: 'Europe/Amsterdam', weekStart: 'monday' },
    };
}

/** The draft the assistant's turn reads: the model and its row counts. */
function clientDeskDraft(rowCounts = { tbl_inv: 8412, tbl_cus: 1040, tbl_pay: 12_210, tbl_raw: 8412 }) {
    return { appId: 'app_1', userId: 'u1', dataModel: clientDesk(), rowCounts };
}

/** A model table with `n` number columns, added to the client desk model. */
function wideModel(n) {
    const model = clientDesk();
    model.tables.push({
        id: 'tbl_wide', key: 'wide', name: 'Wide export', layer: 'model',
        recipe: { steps: [{ from: 'tbl_raw' }] },
        fields: Array.from({ length: n }, (_x, i) => field(`measure_${String(i + 1).padStart(3, '0')}`, 'number')),
    });
    return model;
}

/** A profile of `n` columns as focusProfile hands it to the focus packet. */
function wideProfile(n) {
    return {
        rows: 6_200_000, truncated: true, leftOut: 0,
        columns: Array.from({ length: n }, (_x, i) => ({
            key: `measure_${String(i + 1).padStart(3, '0')}`, type: 'number', filled: 6_100_000, empty: null, distinct: 51_000 + i, min: '0', max: String(1000 + i), personal: null,
        })),
    };
}

module.exports = { clientDesk, clientDeskDraft, wideModel, wideProfile };
