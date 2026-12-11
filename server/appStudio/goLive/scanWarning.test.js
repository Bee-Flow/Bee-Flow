'use strict';

/**
 * The scan advice of the check before publication (goLive/scanWarning.mts): a read the draft adds,
 * on a table above STUDIO_APP_GOLIVE_SCAN_ROWS, without an index on its field, is one line that
 * needs nothing; it never stops a publication.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/goLive/scanWarning.test.js
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanLines, scanRowLimit } = require('./scanWarning.mts');
const { goLiveGate } = require('./gate.mts');
const { sampleDef, sampleModel, variant, gateWorld, publishThrough } = require('./goLive.testkit');

/** The draft's list of orders filters by amount as well (a new read). */
const byAmount = () => variant((d) => {
    const list = d.screens[0].sections[0].children.find((c) => c.props && c.props.source && c.props.source.filter);
    list.props.source.filter.push({ field: 'amount', op: 'gt', value: { kind: 'static', value: 10 } });
});

test('a new read on a large table without an index is named, with its row count only', () => {
    const v = byAmount();
    const lines = scanLines(sampleDef(), v.def, sampleModel(), { orders: 250000 }, 100000);
    assert.deepEqual(lines.map((l) => [l.key, l.need]), [['scan_warning:orders.amount', 'info']]);
    assert.match(lines[0].text, /holds 250,000 rows with no index on that field/);
});

test('a small table, an index on the field, a read the live version had and a limit of 0 give no line', () => {
    const v = byAmount();
    assert.deepEqual(scanLines(sampleDef(), v.def, sampleModel(), { orders: 100000 }, 100000), [], 'at the limit is not above it');
    const indexed = sampleModel();
    indexed.tables[0].fields.find((f) => f.key === 'amount').indexed = true;
    assert.deepEqual(scanLines(sampleDef(), v.def, indexed, { orders: 250000 }, 100000), []);
    const declared = sampleModel();
    declared.tables[0].indexes = [{ fields: ['fld_amount'] }];
    assert.deepEqual(scanLines(sampleDef(), v.def, declared, { orders: 250000 }, 100000), []);
    assert.deepEqual(scanLines(v.def, v.def, sampleModel(), { orders: 250000 }, 100000), [], 'the live version reads it already');
    assert.deepEqual(scanLines(sampleDef(), v.def, sampleModel(), { orders: 250000 }, 0), []);
    assert.equal(scanRowLimit(), 100000);
});

test('a new filter through a link names the join key on the large table and the field of the linked one', () => {
    const model = sampleModel();
    model.tables[0].fields.push({ id: 'fld_customer', key: 'customer', type: 'relation', relation: { table: 'tbl_customers' } });
    model.tables.push({ id: 'tbl_customers', key: 'customers', name: 'Customers', fields: [{ id: 'fld_segment', key: 'segment', type: 'text' }] });
    const v = variant((d) => {
        const list = d.screens[0].sections[0].children.find((c) => c.props && c.props.source && c.props.source.filter);
        list.props.source.filter.push({ field: 'customer.segment', op: 'eq', value: { kind: 'static', value: 'b2b' } });
    });
    const lines = scanLines(sampleDef(), v.def, model, { orders: 250000, customers: 300000 }, 100000);
    assert.deepEqual(lines.map((l) => l.subject).sort(), ['customers.segment', 'orders.customer']);
    model.tables[0].fields.find((f) => f.key === 'customer').indexed = true;
    assert.deepEqual(scanLines(sampleDef(), v.def, model, { orders: 250000, customers: 10 }, 100000), [], 'an indexed join key and a small linked table');
});

test('the advice shows in the check and does not block the publication', async () => {
    const w = gateWorld({ state: { policy: 'block' } });
    w.deps.rowCounts = async () => ({ orders: 250000 });
    const answer = await publishThrough(goLiveGate, w, byAmount().def);
    assert.equal(answer.ok, true);
    assert.deepEqual(answer.judgement.lines.filter((l) => l.code === 'scan_warning').map((l) => [l.subject, l.need]), [['orders.amount', 'info']]);
});
