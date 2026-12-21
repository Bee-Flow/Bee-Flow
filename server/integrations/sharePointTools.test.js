'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SHAREPOINT_TOOLS, changesList } = require('./sharePointDefinitions.mts');
const { executeSharePointTool } = require('./sharePointTools.mts');
const { isSideEffect } = require('../core/automationModel/sideEffectMap');
const { getOutputSchema, synthesizeDryRunOutput } = require('../automation/outputSchemas');
const { actionRetry } = require('../core/automationRunner/actionAttempts');

const ref = { siteId: 'company.sharepoint.com,aa,bb', listId: 'requests' };
const path = '/sites/' + ref.siteId + '/lists/requests/items';
const first = { id: '42', fields: { Title: 'Opening', '@odata.etag': 'other' }, eTag: '"42,1"' };
function graph(responses, oauthScope = 'Sites.ReadWrite.All') {
    const calls = [];
    const deps = {
        resolveMicrosoftSession: async () => ({ accessToken: 'value', oauthProvider: 'microsoft', oauthScope }),
        graphFetch: async (target, session, options) => {
            assert.equal(options.redirect, 'error');
            assert.equal(session.oauthProvider, 'microsoft');
            calls.push([target, options]);
            const response = responses[calls.length - 1];
            if (response instanceof Error) throw response;
            return response;
        },
    };
    const run = (name, args, identity = {}) => executeSharePointTool('sharepoint_' + name, args, { userId: 'u', ...identity }, deps);
    return { calls, run };
}

test('all seven actions have outputs and an explicit dry-run policy', () => {
    assert.equal(SHAREPOINT_TOOLS.length, 7);
    for (const { function: { name } } of SHAREPOINT_TOOLS) {
        assert.ok(getOutputSchema(name).shape);
        assert.equal(isSideEffect(name), changesList(name));
        const step = { type: 'integration_action', tool: name, retry: { max: 2 } };
        assert.equal(actionRetry(step, null) === null, changesList(name));
    }
    assert.equal(synthesizeDryRunOutput('sharepoint_delete_item', { itemId: '77' }).itemId, '77');
});

test('site discovery and list discovery use Graph paths, never the entered URL as an endpoint', async () => {
    const { run, calls } = graph([{ id: ref.siteId }, { value: [{ id: ref.listId, displayName: 'Requests' }] }]);
    const site = await run('get_site', { siteUrl: 'https://company.sharepoint.com/sites/Sales%20team' });
    const lists = await run('list_lists', site);
    assert.equal(calls[0][0], '/sites/company.sharepoint.com:/sites/Sales%20team');
    assert.equal(calls[1][0], '/sites/' + ref.siteId + '/lists?$select=id,displayName,webUrl');
    assert.equal(lists.lists[0].listId, 'requests');
});

test('list actions combine pages and expose the same columns and version as a single-item read', async () => {
    const next = 'https://graph.microsoft.com/v1.0' + path.replaceAll(',', '%2C') + '?$skiptoken=two';
    const { run, calls } = graph([{ value: [first], '@odata.nextLink': next }, { value: [{ id: '43', fields: {} }] }, first], 'Sites.Read.All');
    const result = await run('list_items', ref);
    assert.equal(result.count, 2);
    assert.equal(calls[1][0], path + '?$skiptoken=two');
    assert.deepEqual(result.items[0].fields, { Title: 'Opening' });
    assert.deepEqual(await run('get_item', { ...ref, itemId: 42 }), result.items[0]);
    assert.equal(calls[2][0], path + '/42?$expand=fields');
});

test('a continuation is bound to the exact origin and list and cannot loop', async () => {
    for (const next of ['https://other.example/?cursor=a', 'https://graph.microsoft.com/v1.0/me?x', 'https://graph.microsoft.com/v1.0' + path + '?$expand=fields&$top=100']) {
        const { run, calls } = graph([{ value: [first], '@odata.nextLink': next }]);
        await assert.rejects(run('list_items', ref), /continuation|pagination/);
        assert.equal(calls.length, 1);
    }
    await assert.rejects(graph([{ value: Array(1001).fill(first) }]).run('list_items', ref), /1,000/);
});

test('write calls target only the specified item and preserve a supplied version constraint', async () => {
    const { run, calls } = graph([first, { Status: 'Approved' }, { success: true }]);
    const created = await run('create_item', { ...ref, fields: '{"Title":"Opening"}' });
    assert.equal(created.itemId, '42');
    assert.deepEqual(JSON.parse(calls[0][1].body), { fields: { Title: 'Opening' } });
    assert.equal(calls[0][1].method, 'POST');
    const updated = await run('update_item', { ...created, fields: { Status: 'Approved' } });
    assert.deepEqual(updated.fields, { Status: 'Approved' });
    assert.equal(calls[1][0], path + '/42/fields');
    assert.equal(calls[1][1].method, 'PATCH');
    assert.deepEqual(JSON.parse(calls[1][1].body), updated.fields);
    assert.equal(calls[1][1].headers['If-Match'], created.eTag);
    assert.equal((await run('delete_item', created)).deleted, true);
    assert.equal(calls[2][0], path + '/42');
    assert.equal(calls[2][1].method, 'DELETE');
    assert.equal(calls[2][1].headers['If-Match'], created.eTag);
});

test('declines foreign identity, missing grants, unsafe addresses, missing versions and structured writes before any request', async () => {
    const { run, calls } = graph([]);
    await assert.rejects(run('get_site', { siteUrl: 'https://elsewhere.example/x' }), /site URL/);
    await assert.rejects(run('list_items', ref, { lentConnection: {} }), /own Microsoft/);
    await assert.rejects(run('list_items', ref, { askerUserId: 'someone-else' }), /own Microsoft/);
    await assert.rejects(run('get_item', { ...ref, itemId: '..' }), /itemId/);
    await assert.rejects(run('list_items', { ...ref, listId: '../other' }), /listId/);
    await assert.rejects(run('create_item', { ...ref, fields: { '@odata.id': 'invalid' } }), /column/);
    await assert.rejects(run('create_item', { ...ref, fields: { data: { nested: true } } }), /column/);
    for (const eTag of [undefined, '*', 'invalid\r\nheader']) {
        await assert.rejects(run('delete_item', { ...ref, itemId: '1', eTag }), /eTag/);
    }
    assert.equal(calls.length, 0);
    const readonly = graph([], 'Sites.Read.All');
    await assert.rejects(readonly.run('create_item', { ...ref, fields: { Title: 'Test' } }), /permissions/);
    assert.equal(readonly.calls.length, 0);
});

test('write conflicts are clear without disclosing an upstream payload', async () => {
    const { run } = graph([Object.assign(new Error('private upstream text'), { graphStatus: 412 })]);
    await assert.rejects(run('update_item', { ...ref, itemId: 42, fields: { Status: 'Approved' } }), err => {
        assert.match(err.message, /has changed/);
        assert.doesNotMatch(err.message, /private upstream/);
        return true;
    });
});
