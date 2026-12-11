'use strict';

/**
 * A table in a warehouse layer (accessFilter.js resolveScope): only its owner reads it, nobody
 * writes it through the record path (its load run does, through the bulk write guard), and no
 * role, row rule or default can open it. A viewer that asks for its rows gets the 403 of every
 * read (appStudio/dataReadRunner.js).
 *
 * Run: cd server && node --test core/dataEngine/accessFilter.warehouse.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const accessFilter = require('./accessFilter');

/** A raw table whose access says, wrongly, that everyone may do everything: the layer wins. */
const RAW = {
    id: 'tbl_raw001', key: 'orders_raw', layer: 'raw', fields: [{ id: 'f1', key: 'total', type: 'number' }],
    access: { default: 'all', roles: { viewer: { read: 'all', create: true, update: 'all', delete: 'all' } }, rowFilters: {} },
};
const PLAIN = { ...RAW, id: 'tbl_app001', key: 'orders', layer: undefined };

test('a viewer gets 403 on a raw table, whatever its access block says', () => {
    const { requireReadableTable } = require('../../appStudio/dataReadRunner');
    const ctx = { model: { tables: [RAW, PLAIN] }, role: 'viewer' };
    assert.throws(() => requireReadableTable(ctx, RAW.id), (e) => e.status === 403);
    assert.equal(requireReadableTable(ctx, PLAIN.id).id, PLAIN.id, 'the same access on an app table opens it');
    assert.equal(requireReadableTable({ ...ctx, role: 'owner' }, RAW.id).id, RAW.id, 'the owner reads it');
    assert.equal(accessFilter.compileAccessFilter(RAW, 'viewer', { id: 'v' }, 'read').where, '1=0');
});

test('the viewer\'s 403 on a raw table is written to the audit list, with the table and who asked only', async () => {
    const userStore = require('../../stores/userStore');
    const was = userStore.logAccessAudit;
    const audits = [];
    userStore.logAccessAudit = async (...a) => { audits.push(a); };
    try {
        const { requireReadableTable } = require('../../appStudio/dataReadRunner');
        const ctx = { model: { tables: [RAW, PLAIN] }, role: 'viewer', app: { id: 'app-1', organizationId: 'org-1' }, viewer: { id: 'viewer-1' } };
        assert.throws(() => requireReadableTable(ctx, RAW.id), (e) => e.status === 403);
        assert.throws(() => requireReadableTable({ ...ctx, model: { tables: [{ ...PLAIN, access: { default: 'none', roles: {}, rowFilters: {} } }] } }, PLAIN.id), (e) => e.status === 403);
        await new Promise((r) => setImmediate(r));
        assert.deepEqual(audits, [['studio_wh_access_refused', 'studio_app', 'app-1', 'viewer-1', null, { tableId: RAW.id }, 'org-1']], 'only the raw table\'s refusal');
    } finally {
        userStore.logAccessAudit = was;
    }
});

test('nobody writes a raw table through the record path, the owner neither', () => {
    for (const role of ['owner', 'viewer', null]) {
        for (const action of ['create', 'update', 'delete']) {
            assert.throws(() => accessFilter.assertCanWrite(RAW, role, action), (e) => e.status === 403, `${role} ${action}`);
        }
    }
});
