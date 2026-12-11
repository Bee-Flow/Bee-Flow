/**
 * A row typed in the rows view and refused (POST and PATCH /:id/data/tables/:tableId/records): the
 * answer names the field by the name the person gave it, says what it takes, and carries a key with
 * values (`details.msg`) for their language (appStudio/dataModel/rowWriteWords.mts). A value a number
 * field cannot hold is refused before the write, so nothing reaches the app's database.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioAppData.rowWords.test.js
 */

'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../testUtils/routeHarness');

const APP_ID = '5b0a7c1e-0000-4000-8000-0000000000cd';
const DEALS = { id: 'tbl_deals1', key: 'deals', name: 'Deals', fields: [
    { id: 'fld_t', key: 'title', name: 'Title', type: 'text' },
    { id: 'fld_a', key: 'amount', name: 'Amount', type: 'number', subtype: 'integer' },
] };

const { db, api } = h.routeUnderTest(test, '/api/studio-apps', () => require('./studioAppData'), {
    answer: (sql) => {
        if (/FROM studio_apps\b/i.test(sql)) {
            return { rows: [{ id: APP_ID, user_id: h.USER.id, organization_id: 'org1', name: 'Deals', definition: {}, engine: 'pg', is_published: true }] };
        }
        if (/FROM studio_app_data_meta\b/i.test(sql)) {
            return { rows: [{ app_id: APP_ID, owner_user_id: h.USER.id, model: { tables: [DEALS], roles: [] }, model_version: 3 }] };
        }
        return undefined;
    },
});

const records = `/api/studio-apps/${APP_ID}/data/tables/${DEALS.id}/records`;

test('decimals in a whole-number field are refused with the field named, on create and on update, and nothing is written', async () => {
    await db.settle();
    const create = await api.call('POST', records, { body: { values: { title: 'Big deal', amount: 9999.5 } } });
    assert.strictEqual(create.status, 422, JSON.stringify(create.body));
    assert.strictEqual(create.body.code, 'invalid_value');
    assert.strictEqual(create.body.error, '“Amount” takes whole numbers only, without decimals.');
    assert.deepStrictEqual(create.body.details.msg, { key: 'studio_apps_tables.write.whole_only', values: { field: 'Amount' } });
    assert.strictEqual(create.body.details.field, 'amount');

    const update = await api.call('PATCH', `${records}/rec_1`, { body: { values: { amount: 'twelve' } } });
    assert.strictEqual(update.status, 422, JSON.stringify(update.body));
    assert.strictEqual(update.body.details.msg.key, 'studio_apps_tables.write.not_number');
    assert.ok(!db.queries.some((q) => /\b(INSERT|UPDATE)\b/i.test(q) && /deals/i.test(q)), 'no row written');
});
