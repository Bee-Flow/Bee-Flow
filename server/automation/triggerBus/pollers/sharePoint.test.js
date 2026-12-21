'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createSharePointPollers } = require('./sharePoint.mts');
const { validateDefinition } = require('../../validate');
const { buildAppEventProviders } = require('../../builderTools/triggerProviders');
const { getEventDef } = require('../../triggerSources');
const { pickMatcher } = require('../filters');
const { mayReadSource } = require('../sourceAccess.mts');

const event = 'list.item.changed';
const filter = { siteId: 'company.sharepoint.com,aa,bb', listId: 'requests' };
const path = '/sites/' + filter.siteId + '/lists/' + filter.listId + '/items/delta';
const link = token => 'https://graph.microsoft.com/v1.0' + path + '?token=' + token;
const page = (value, token) => ({ value, '@odata.deltaLink': link(token) });
const next = (value, token) => ({ value, '@odata.nextLink': link(token) });
const row = (id, status) => ({ id, fields: { Status: status }, eTag: '"v1"' });

function example(pages) {
    const sub = { id: 'list-watch', userId: 'owner', filter, lastCursor: null };
    const paths = [];
    let oauthScope = 'Sites.Read.All';
    const poll = createSharePointPollers({
        microsoftSession: async () => ({ oauthProvider: 'microsoft', accessToken: 'value', oauthScope }),
        msGraphClient: () => ({ graphFetch: async (target, session, opts) => {
            assert.equal(opts.redirect, 'error');
            paths.push(target);
            const response = pages.shift();
            if (response instanceof Error) throw response;
            return response;
        } }),
        store: () => ({ updateSubscription: async (id, patch) => {
            assert.equal(id, sub.id);
            sub.lastCursor = patch.lastCursor;
        } }),
    })[event];
    return { sub, tick: () => poll(sub, {}), paths, revoke: () => { oauthScope = 'Mail.Read'; } };
}

test('starts with future changes and delivers only the latest non-deleted state of each item', async () => {
    const { tick, paths, sub } = example([
        page([row('1', 'old')], 'a'),
        next([row('2', 'new'), row('3', 'new')], 'b'),
        page([row('2', 'updated'), { id: '3', deleted: {} }, row('4', 'new')], 'c'),
        page([], 'c'),
    ]);
    assert.deepEqual(await tick(), []);
    assert.match(paths[0], /token=latest/);
    const changes = await tick();
    assert.deepEqual(changes.map(r => [r.itemId, r.fields.Status]), [['2', 'updated'], ['4', 'new']]);
    assert.equal(pickMatcher('sharepoint', event)(changes[0], filter), true);
    assert.equal(pickMatcher('sharepoint', event)(changes[0], { ...filter, listId: 'other' }), false);
    assert.deepEqual(await tick(), []);
    assert.deepEqual(paths.slice(1), ['a', 'b', 'c'].map(s => path + '?token=' + s));
    assert.doesNotMatch(sub.lastCursor, /updated|fields/);
});

test('an unfinished page sequence continues from the stored link on the next tick', async () => {
    const pending = Array.from({ length: 5 }, (_, i) => next([row(String(i), 'seen')], 'b' + i));
    const { tick, paths } = example([page([], 'a'), ...pending, page([row('9', 'later')], 'c')]);
    await tick();
    assert.equal((await tick()).length, 5);
    assert.equal((await tick())[0].itemId, '9');
    assert.equal(paths.at(-1), path + '?token=b4');
});

test('neither a broken Graph feed nor a missing grant advances the cursor or leaks the upstream message', async () => {
    const { tick, sub, paths, revoke } = example([
        page([], 'a'),
        page([row('1', 'new')], 'a'),
        { value: [], '@odata.nextLink': 'https://other.example/?cursor=lost' },
        Object.assign(new Error('private upstream text'), { graphStatus: 410 }),
    ]);
    await tick();
    const original = sub.lastCursor;
    await assert.rejects(tick(), /repeated/);
    await assert.rejects(tick(), /continuation/);
    await assert.rejects(tick(), /history expired/);
    revoke();
    await assert.rejects(tick(), /Connections/);
    assert.equal(paths.length, 4);
    assert.equal(sub.lastCursor, original);
});

test('a changed target starts over, and a forged same-site cursor cannot follow another list', async () => {
    const { tick, sub, paths } = example([page([], 'initial')]);
    sub.lastCursor = JSON.stringify({ ...filter, link: link('x').replace('/requests/', '/other/'), anchor: false });
    await assert.rejects(tick(), /continuation/);
    assert.deepEqual(paths, []);
    sub.lastCursor = JSON.stringify({ ...filter, listId: 'other', link: link('x'), anchor: false });
    await tick();
    assert.match(paths[0], /token=latest/);
});

test('only SharePoint access enables this event, including while polling a saved subscription', async () => {
    const sources = apps => buildAppEventProviders({ availableAppIds: new Set(apps) }).find(p => p.id === 'sharepoint');
    assert.equal(sources(['onedrive']), undefined);
    assert.equal(sources(['sharepoint']).events[0].deliverability, 'ok');
    assert.equal(getEventDef('sharepoint', event).sample.fields.Status, 'New');
    const mayRead = app => mayReadSource({ userId: 'owner', provider: 'sharepoint', eventType: event }, null, {
        ownerRefusal: async () => null,
        resolveGate: async () => ({ effectiveIntegrations: new Set([app]), isAppOn: id => id === app }),
    });
    assert.equal(await mayRead('onedrive'), false);
    assert.equal(await mayRead('sharepoint'), true);
});

test('missing or unsafe IDs can be fixed in a draft but never activated, including on an additional trigger', () => {
    const build = selection => ({ id: 'app', kind: 'app_event', appEvent: { provider: 'sharepoint', event, filter: selection } });
    const errors = def => validateDefinition(def).errors.filter(e => e.code === 'trigger.sharepoint_id');
    const base = { steps: [], edges: [], trigger: build(filter) };
    assert.deepEqual(errors(base), []);
    const incomplete = { ...base, trigger: build(null) };
    assert.equal(errors(incomplete).length, 2);
    assert.equal(validateDefinition(incomplete, { stage: 'draft' }).ok, true);
    const extra = { ...base, trigger: { id: 'manual', kind: 'manual' }, triggers: [build({ ...filter, listId: '../other' })] };
    assert.match(errors(extra)[0].path, /appEvent.filter.listId/);
});
