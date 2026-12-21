'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { applyToolCall, emptyDefinition } = require('../../builderTools');

async function setup() {
    const draft = { userId: 'test', def: emptyDefinition() };
    await applyToolCall('builder_propose_trigger', { kind: 'manual' }, draft);
    return {
        draft,
        add: options => applyToolCall('builder_add_http_request', { url: 'https://inventory.example/items', ...options }, draft),
        update: (stepId, patch) => applyToolCall('builder_update_step', { stepId, patch }, draft),
    };
}

const paging = { mode: 'nextUrl', itemsPath: 'value', nextPath: '@odata.nextLink' };

test('new HTTP actions check status by default and accept explicit status and list settings', async () => {
    const { add, update } = await setup();
    const { added } = await add({});
    assert.equal(added.acceptedStatuses, '200-299');
    const configured = await update(added.id, { acceptedStatuses: '200-299,404', httpPagination: paging });
    assert.deepEqual(configured.updated.httpPagination, paging);
    assert.equal(configured.updated.acceptedStatuses, '200-299,404');
    const single = await update(added.id, { httpPagination: null, method: 'POST' });
    assert.equal(single.updated.httpPagination, undefined);
    assert.equal(single.updated.method, 'POST');
});

test('a refused HTTP add or patch does not change the stored step', async () => {
    const { draft, add, update } = await setup();
    const rejected = await add({ httpPagination: paging, method: 'POST' });
    assert.match(rejected.error, /GET/);
    assert.equal(draft.def.steps.length, 0);
    const { added } = await add({ acceptedStatuses: 'all', httpPagination: paging });
    assert.deepEqual(added.httpPagination, paging);
    const before = structuredClone(draft.def.steps);
    assert.match((await update(added.id, { askOnce: true })).error, /reuse/);
    assert.match((await update(added.id, { acceptedStatuses: '2xx' })).error, /status codes/);
    assert.deepEqual(draft.def.steps, before);
});
