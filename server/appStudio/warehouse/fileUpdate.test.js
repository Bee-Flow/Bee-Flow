'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../../testUtils/routeHarness');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { toolWorld, OWNER, SOURCE_ID, MODEL, sourceRow } = require('./warehouseTools.testkit');
const { updateSourceFile } = require('./fileUpdate.mts');

const app = { id: 'app_wt', userId: OWNER };
const input = { action: 'review', attachmentId: 'att_ok', format: 'csv', fileName: 'contacts.csv' };
const path = `/api/studio-apps/app_wt/warehouse/sources/${SOURCE_ID}/file`;

function fileWorld(options = {}) {
    const model = structuredClone(MODEL);
    const { id, name, load } = model.connectors[0];
    model.connectors = [{ id, name, kind: 'file', file: { attachmentId: 'att_old', headerRow: 1, skipRows: 2, format: 'csv' }, load }];
    const world = toolWorld({ model, ...options });
    const wd = { tools: world.deps, getSaved: async () => ({ model: world.draft.dataModel, version: 3 }) };
    return { ...world, wd };
}

function fileRoute(t, userId, wizardDeps) {
    const deps = { getApp: async (id) => id === app.id ? app : null, wizardDeps };
    const api = h.serve('/api/studio-apps', warehouseRouter({ deps, gates: [] }), { user: { id: userId } });
    t.after(() => api.close());
    return (body) => api.call('POST', path, { body });
}

test('a new file is checked without exposing values and saved with the existing mapping', async (t) => {
    const { calls, wd, draft } = fileWorld({ rows: [sourceRow(1), sourceRow(1), { ...sourceRow(2), extra: 'unexpected' }] });
    const post = fileRoute(t, OWNER, wd);
    const preview = await post(input);
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body, { version: 3, saved: false, accepted: 3, duplicates: 1, rejected: 0, missing: [], extra: 1,
        read: 3, more: false, keys: ['ext_id'], reconciles: false, compatible: true });
    assert.equal(calls.persist.length, 0);
    const out = await post({ ...input, action: 'save', expectedVersion: preview.body.version });
    assert.equal(out.status, 200);
    assert.equal(out.body.saved, true);
    const { next, rebase } = calls.persist[0];
    const expected = structuredClone(draft.dataModel);
    Object.assign(expected.connectors[0].file, { attachmentId: 'att_ok', fileName: 'contacts.csv' });
    assert.deepEqual(next, expected);
    assert.equal(rebase({}).error, 'review_outdated');
    assert.equal(calls.runNow.length, 0);
    assert.equal(calls.audit.length, 1);
});

test('the file must belong to this app and only its owner can review or save', async (t) => {
    const { wd, calls } = fileWorld();
    const other = fileRoute(t, 'builder', wd);
    const owner = fileRoute(t, OWNER, wd);
    assert.equal((await other(input)).status, 404);
    assert.equal((await other({ ...input, action: 'save', expectedVersion: 3 })).status, 404);
    assert.equal((await owner({ ...input, attachmentId: 'att_gone' })).status, 422);
    assert.equal((await owner({ ...input, load: {} })).status, 400);
    assert.equal((await owner({ ...input, action: 'save', expectedVersion: 2 })).status, 409);
    assert.equal((await owner({ ...input, action: 'save' })).status, 409);
    assert.equal(calls.persist.length, 0);
    assert.equal(calls.reads, 0);
});

test('empty files, missing columns, invalid source ids and closed warehouse never change the mapping', async () => {
    for (const options of [{ rows: [] }, { rows: [{ ext_id: 'one' }] }, { available: false }, { model: MODEL }]) {
        const { wd, calls } = fileWorld(options);
        await assert.rejects(updateSourceFile(app, SOURCE_ID, { ...input, action: 'save', expectedVersion: 3 }, wd),
            (e) => ['warehouse_off', 'source_not_found', 'file_incompatible'].includes(e.code));
        assert.equal(calls.persist.length, 0);
    }
});
