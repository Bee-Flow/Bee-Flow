'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('../../testUtils/routeHarness');
const { warehouseRouter } = require('../../routes/studioWarehouse.mts');
const { MODEL, RAW_ID, OWNER } = require('./warehouseTools.testkit.js');

const app = { id: 'app_check', userId: OWNER };
const id = 'tbl_sales01';
const url = `/api/studio-apps/${app.id}/warehouse/models/${id}`;
const grain = { kind: 'grain', fields: ['ext_id'], severity: 'block' };
const rule = { kind: 'not_null', field: 'email', severity: 'warn' };

function setup(t, conflict = false) {
    const table = { id, key: 'sales', layer: 'model', fields: MODEL.tables[0].fields, checks: [grain] };
    const state = { model: { tables: [MODEL.tables[0], table] }, version: 4, reads: 0, audits: [] };
    const modelDeps = {
        serverEngine: () => 'pg', appEngine: async () => 'pg', availability: async () => ({ ok: true }),
        getSnapshot: async () => ({ model: state.model, version: state.version }),
        saveModel: async (_app, model, expected) => {
            if (conflict || state.version !== expected) return { conflict: true };
            state.model = model;
            state.version++;
            return { ok: true };
        },
        audit: async (name, _where, _user, details) => state.audits.push({ name, details }),
        read: async () => { state.reads++; return [{ n: 2 }]; },
    };
    const api = h.serve('/api/studio-apps', warehouseRouter({ gates: [], deps: { getApp: async () => app, modelDeps } }),
        { user: { id: OWNER, role: 'user' } });
    t.after(() => api.close());
    const post = (body, options = {}) => api.call('POST', url + '/checks', { body: { expectedVersion: state.version, ...body }, ...options });
    return { state, post, api };
}

test('the owner can review, add, edit and remove a single rule while keeping the grain', async (t) => {
    const { state, post } = setup(t);
    const review = await post({ action: 'review', check: rule });
    assert.deepEqual(review.body, { saved: false, failures: 2 });
    assert.equal(state.reads, 1);
    assert.equal(state.version, 4);
    assert.equal((await post({ action: 'add', check: rule })).status, 200);
    assert.deepEqual(state.model.tables[1].checks, [grain, rule]);
    const changed = { kind: 'row_count', min: 4, severity: 'block', name: 'Minimum' };
    assert.equal((await post({ action: 'edit', index: 1, check: changed })).status, 200);
    assert.deepEqual(state.model.tables[1].checks, [grain, changed]);
    assert.equal((await post({ action: 'remove', index: 1 })).status, 200);
    assert.deepEqual(state.model.tables[1].checks, [grain]);
    assert.deepEqual(state.audits.map((a) => a.details.action), ['add', 'edit', 'remove']);
    assert.deepEqual(state.audits[1].details, { tableId: id, action: 'edit', kind: 'row_count', severity: 'block' });
});

test('missing columns, invalid ranges, changes to the grain and non-owners never read rows or save', async (t) => {
    const { state, post, api } = setup(t);
    for (const check of [
        { ...rule, field: 'missing' }, { kind: 'row_count', min: 3, max: 2, severity: 'warn' },
        { kind: 'expression', expr: 'amount + 1', severity: 'warn' },
    ]) assert.equal((await post({ action: 'review', check })).status, 422);
    assert.equal((await post({ action: 'add', check: grain })).status, 400);
    assert.equal((await post({ action: 'remove', index: 0 })).status, 422);
    assert.equal((await post({ action: 'edit', check: rule, index: 2 })).status, 422);
    assert.equal((await post({ action: 'add', check: rule }, { user: { id: 'someone-else' } })).status, 404);
    assert.equal((await api.call('POST', url.replace(id, RAW_ID) + '/checks', { body: { action: 'add', check: rule, expectedVersion: 4 } })).status, 404);
    assert.deepEqual([state.reads, state.version], [0, 4]);
});

test('a concurrent change prevents both check edits and recipe publishes', async (t) => {
    const { state, post, api } = setup(t, true);
    assert.equal((await post({ action: 'remove', index: 1, expectedVersion: 2 })).status, 409);
    assert.equal((await post({ action: 'add', check: rule })).status, 409);
    assert.equal((await api.call('POST', url + '/recipe', { body: { steps: [{ from: RAW_ID }], expectedVersion: 3 } })).status, 409);
    assert.equal(state.audits.length, 0);
});
