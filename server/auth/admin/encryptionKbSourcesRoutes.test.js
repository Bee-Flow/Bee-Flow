/**
 * GET/PUT /organizations/:id/encryption/kb-sources (auth/admin/encryptionKbSourcesRoutes.js): the "do not index encrypted sources" choice.
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test auth/admin/encryptionKbSourcesRoutes.test.js
 */
'use strict';

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert');
const h = require('../../testUtils/routeHarness');

let adminOf = new Set(['orgA']);
let tier = 'managed';
const rows = new Map();
const audits = [];

h.recordDb();
h.openGates({ isOrgAdminForOrg: async (req, id) => adminOf.has(id) });
const userStore = require('../../stores/userStore');
userStore.logAccessAudit = async (...a) => { audits.push(a); };
const configStore = require('../../stores/configStore');
configStore.getConfig = async (key) => rows.get(key) ?? null;
configStore.setConfig = async (key, value) => { rows.set(key, value); };
require('../../stores/encryptionPolicy').resolvePolicy = async () => ({ tier });

const router = require('./encryptionKbSourcesRoutes');
const dispatch = h.dispatcher(router, { session: () => ({ user: { id: 'adm' } }) });
const url = (id = 'orgA') => `/organizations/${id}/encryption/kb-sources`;

test.beforeEach(() => { adminOf = new Set(['orgA']); tier = 'managed'; rows.clear(); audits.length = 0; });

test('the default follows the tier: off on Managed, on on zero-knowledge', async () => {
    assert.deepStrictEqual((await dispatch({ method: 'GET', url: url() })).body, { skip: false, isDefault: true });
    tier = 'zk';
    assert.deepStrictEqual((await dispatch({ method: 'GET', url: url() })).body, { skip: true, isDefault: true });
});

test('an admin saves a choice, it is audited and wins over the default', async () => {
    tier = 'zk';
    const res = await dispatch({ method: 'PUT', url: url(), body: { skip: false } });
    assert.strictEqual(res.statusCode, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body, { skip: false, isDefault: false });
    assert.strictEqual(audits[0][0], 'org.encryption.kb_sources');
});

test('someone who does not administer the organisation is refused', async () => {
    const res = await dispatch({ method: 'PUT', url: url('orgB'), body: { skip: true } });
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(rows.size, 0);
});

test('a body that is not a boolean is refused', async () => {
    const res = await dispatch({ method: 'PUT', url: url(), body: { skip: 'yes' } });
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(rows.size, 0);
});
