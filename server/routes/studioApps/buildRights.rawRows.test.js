'use strict';
/**
 * The rows a source loads (a warehouse layer table) are read by the app's owner alone. A builder
 * reads the rows of the app's own tables in the designer (buildRights.test.js), but no data route
 * (records, query, batch) gives them a loaded table. Real routers behind their real gates over
 * PGlite (testUtils/studioAppBuilders.js), with the warehouse on.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioApps/buildRights.rawRows.test.js
 */

process.env.STUDIO_APP_ENGINE = 'pg';
process.env.STUDIO_WH_ENABLED = '1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { useBuilderOrg, OWNER, BUILDER } = require('../../testUtils/studioAppBuilders');

const org = useBuilderOrg();
let appId = '';
/** @type {ReturnType<typeof org.serve>} */
let api;
const url = (path) => `/api/studio-apps/${appId}${path}`;

before(async () => {
    appId = await org.setup({ definition: { screens: [{ id: 'home', name: 'Home', sections: [] }], actions: {} } });
    const saved = await require('../../stores/studioAppDataStore').saveDataModel(appId, OWNER.id, {
        roles: [], roleMapping: { default: null, byGroup: {} },
        tables: [
            { id: 'tbl_deals', key: 'deals', name: 'Deals', access: { default: 'app', roles: {}, rowFilters: {} }, fields: [{ id: 'fld_title', key: 'title', type: 'text' }] },
            { id: 'tbl_rawrows', key: 'raw_rows', name: 'Loaded rows', layer: 'raw', access: { default: 'owner', roles: {}, rowFilters: {} }, fields: [{ id: 'fld_email', key: 'email', type: 'text' }] },
        ],
    });
    assert.ok(!saved.invalid && !saved.error, JSON.stringify(saved));
    const all = express.Router();
    all.use(require('../studioApps'));
    all.use(require('../studioAppData'));
    api = org.serve(all);
    const added = await api.call('POST', url('/builders'), { user: OWNER, body: { userId: BUILDER.id } });
    assert.equal(added.status, 201, added.text);
}, { timeout: 120_000 });
after(() => org.close());

test('a builder reads a loaded table through no data route; the owner does, and the app\'s own tables stay open to the builder', async () => {
    assert.equal((await api.call('GET', url('/data/tables/tbl_rawrows/records'), { user: OWNER })).status, 200);
    const list = await api.call('GET', url('/data/tables/tbl_rawrows/records'), { user: BUILDER });
    assert.equal(list.status, 403, list.text);
    const query = await api.call('POST', url('/data/query'), { user: BUILDER, body: { tableId: 'tbl_rawrows', aggregates: [{ fn: 'count', as: 'n' }] } });
    assert.ok(query.status >= 400 && query.status < 500, `${query.status} ${query.text}`);
    const batch = await api.call('POST', url('/data/batch'), { user: BUILDER, body: { reads: [{ id: 'r1', kind: 'records', tableId: 'tbl_rawrows' }, { id: 'r2', kind: 'records', tableId: 'tbl_deals' }] } });
    assert.equal(batch.status, 200, batch.text);
    assert.equal(batch.body.results[0].ok, false, JSON.stringify(batch.body.results[0]));
    assert.equal(batch.body.results[1].ok, true, JSON.stringify(batch.body.results[1]));
});
