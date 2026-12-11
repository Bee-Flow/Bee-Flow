'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { applyProposeFieldChange, changeOf } = require('./fieldChangeTool.mts');
const { holdCall } = require('../../usecases/ai/appStudioBuilder/heldChanges.mts');

const APP = { id: 'app_1', userId: 'u_owner' };
const PROPOSAL = { tableId: 'tbl_o', table: 'orders', field: 'amount', newField: { key: 'amount_new', type: 'number' }, counts: { rows: 120, values: 118, wontFit: 2, places: 3 }, liveReads: true, busy: false, open: null, steps: [{ key: 'add', text: '…' }] };

function deps(calls = []) {
    return {
        getApp: async () => APP, canWrite: () => true,
        propose: async (_app, input) => { calls.push(['propose', input]); return PROPOSAL; },
        start: async (_app, input) => { calls.push(['start', input]); return { change: { id: 'fc_1', step: 'filling' }, jobId: 'job_1' }; },
    };
}
const ARGS = { tableId: 'tbl_o', fieldId: 'fld_a', change: { type: 'number', required: true, extra: 'x' } };

test('by default the tool proposes the steps with counts and waits for approval', async () => {
    const calls = [];
    const out = await applyProposeFieldChange({ appId: 'app_1', userId: 'u_owner' }, ARGS, deps(calls));
    assert.equal(out.awaitingApproval, true);
    assert.deepEqual(out.counts, PROPOSAL.counts);
    assert.deepEqual(calls.map((c) => c[0]), ['propose'], 'nothing started');
    assert.deepEqual(calls[0][1].change, { type: 'number', required: true }, 'only the keys the route knows');
});

test('start: true starts the route, and only the owner may', async () => {
    const calls = [];
    const out = await applyProposeFieldChange({ appId: 'app_1', userId: 'u_owner' }, { ...ARGS, start: true }, deps(calls));
    assert.deepEqual([out.started, out.changeId, out.jobId], [true, 'fc_1', 'job_1']);
    assert.equal(calls[0][1].actorId, 'u_owner');
    const builder = await applyProposeFieldChange({ appId: 'app_1', userId: 'u_builder' }, { ...ARGS, start: true }, deps());
    assert.match(builder.error, /only the owner/);
});

test('over MCP the start is refused with the sentence that a person starts it in the editor; the proposal still answers', async () => {
    const calls = [];
    const mcp = { appId: 'app_1', userId: 'u_owner', builderSessionId: 'mcp_app_1' };
    const out = await applyProposeFieldChange(mcp, { ...ARGS, start: true }, deps(calls));
    assert.equal(out.code, 'needs_person');
    assert.match(out.error, /Only a person can start this field change, in the app editor/);
    assert.deepEqual(calls, [], 'nothing saved, no job');
    assert.equal((await applyProposeFieldChange(mcp, ARGS, deps(calls))).awaitingApproval, true);
});

test('a refusal of the route comes back as its sentence and code', async () => {
    const d = { ...deps(), propose: async () => { throw Object.assign(new Error('Table "orders" is being filled.'), { status: 409, code: 'table_busy' }); } };
    assert.deepEqual(await applyProposeFieldChange({ appId: 'app_1', userId: 'u_owner' }, ARGS, d), { error: 'Table "orders" is being filled.', code: 'table_busy' });
    assert.deepEqual(changeOf({ computed: { expr: 'a + 1' }, unique: 'yes' }), { computed: { expr: 'a + 1' } });
});

test('the start waits for the user\'s confirmation; the proposal does not', () => {
    const draft = { dataModel: { tables: [{ id: 'tbl_o', key: 'orders', name: 'Orders' }] }, rowCounts: { tbl_o: 5 } };
    assert.equal(holdCall('app_propose_field_change', ARGS, draft), null);
    const held = holdCall('app_propose_field_change', { ...ARGS, start: true }, draft);
    assert.match(held.card.prompt, /field "fld_a" of table "Orders" \(type number, required\)/);
});
