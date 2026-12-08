'use strict';

/**
 * The try route on a wide table: the split wizard sends the fields of the table it is designing,
 * and a table may hold up to DATA_LIMITS.MAX_FIELDS_PER_TABLE fields, more than the 40 rules a try
 * takes. Such a list is accepted; one past the table limit is not.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test routes/studioAppDerive.wideTable.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const { deriveRouter } = require('./studioAppDerive.mts');
const { DATA_LIMITS } = require('../core/dataEngine/dataModel/vocabulary');

const OWNER = 'owner-1';
const app = { id: 'app-1', userId: OWNER, organizationId: 'org-1' };
const TABLE = { id: 'tbl_wide01', key: 'wide', fields: [{ key: 'description', type: 'text' }, { key: 'speeds', type: 'number' }] };
const RULE = { id: 'dr_speeds01', kind: 'regex', target: 'speeds', from: 'description', patterns: ['(\\d+)SPD'] };

let server;
let base;
const tried = [];

before(async () => {
    const web = express();
    web.use((req, _res, next) => { req.session = { user: { id: OWNER } }; next(); });
    const none = async () => { throw new Error('not used'); };
    web.use('/api/studio-apps', deriveRouter({
        gates: [],
        deps: {
            getApp: async (id) => (id === app.id ? app : null),
            getModel: async () => ({ tables: [TABLE], connectors: [] }),
            start: none, status: none, dryRun: none, propose: none,
            tryRules: async (_ctx, input) => { tried.push(input); return { rows: [], fill: {} }; },
        },
    }));
    web.use(require('../core/http/terminalErrorHandler').terminalErrorHandler);
    server = http.createServer(web);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}/api/studio-apps/${app.id}/data/tables/${TABLE.id}/derive/try`;
});
after(() => new Promise((r) => server.close(r)));

const fieldsOf = (n) => Array.from({ length: n }, (_, i) => ({ key: `col_${i}`, type: 'text', name: `Col ${i}` }));
const post = async (body) => {
    const res = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return res.status;
};

test('a try with the fields of a table wider than 40 columns is accepted', async () => {
    assert.equal(await post({ rules: [RULE], rows: [{ description: 'A 3SPD' }], fields: fieldsOf(DATA_LIMITS.MAX_FIELDS_PER_TABLE) }), 200);
    assert.equal(tried.at(-1).fields.length, DATA_LIMITS.MAX_FIELDS_PER_TABLE);
});

test('a try with more fields than a table can hold is refused', async () => {
    assert.equal(await post({ rules: [RULE], fields: fieldsOf(DATA_LIMITS.MAX_FIELDS_PER_TABLE + 1) }), 400);
});
