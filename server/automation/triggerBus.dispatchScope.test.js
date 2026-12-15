// @typecheck
'use strict';

/**
 * Fan-out scoping for providers that are declared at runtime rather than
 * hardcoded.
 *
 * dispatchEvent used to broadcast to every subscription in every organisation
 * whenever an event arrived without a userId and its provider happened not to
 * be in one of two hardcoded sets. That was survivable while the provider list
 * was a fixed array nobody could extend; with integrations declaring their own
 * providers it is a hole that widens on its own, so the default is now to drop.
 *
 * Run: node --test automation/triggerBus.dispatchScope.test.js
 */

const { test } = require('node:test');
const assert = require('assert');

const { installDispatchStubs, tick } = require('./triggerBus.testkit');
const { dispatchedRuns, storePath, USERS } = installDispatchStubs();

const { registerTriggerSource } = require('./triggerSources');
const { dispatchEvent, dispatchOrgScopedEvent, dispatchToSubscription } = require('./triggerBus/dispatch');

const declaration = (id, scope) => ({
    id,
    label: id,
    order: 500,
    defaultEvent: 'thing.happened',
    availability: { kind: 'check', check: id },
    events: [{
        id: 'thing.happened',
        label: 'Thing happened',
        fields: ['x'],
        sample: { x: 1 },
        scope,
        source: {
            kind: 'poll_diff', tool: 't', requiresIntegration: id,
            itemsPath: 'i', idPath: 'id', changePaths: ['x'],
            emit: { mode: 'item', map: { x: 'x' } },
        },
    }],
});

test('an unknown provider with no userId and no orgId is dropped, not broadcast', async () => {
    dispatchedRuns.length = 0;
    const runs = await dispatchEvent({ provider: 'never-declared', event: 'thing.happened', payload: {} });
    await tick();
    assert.deepStrictEqual(runs, [], 'no subscription is run');
    assert.deepStrictEqual(dispatchedRuns, [], 'and no automation from any org executed');
});

test('a provider declared user-scoped still refuses an unidentified event', async () => {
    registerTriggerSource(declaration('acme-user', 'user'), { origin: 'test' });
    dispatchedRuns.length = 0;
    const runs = await dispatchEvent({ provider: 'acme-user', event: 'thing.happened', payload: {} });
    await tick();
    assert.deepStrictEqual(runs, []);
    assert.deepStrictEqual(dispatchedRuns, []);
});

test('a provider declared org-scoped reaches only its own organisation', async () => {
    registerTriggerSource(declaration('acme-org', 'org'), { origin: 'test' });
    dispatchedRuns.length = 0;
    const runs = await dispatchEvent({ provider: 'acme-org', event: 'thing.happened', payload: {}, orgId: 'org-A' });
    await tick();
    assert.strictEqual(runs.length, 1);
    assert.deepStrictEqual(dispatchedRuns, ['auto-orgA']);
});

test('a declared provider still honours the identified subscriber', async () => {
    dispatchedRuns.length = 0;
    await dispatchEvent({ provider: 'acme-user', event: 'thing.happened', payload: {}, userId: 'user-orgB' });
    await tick();
    assert.deepStrictEqual(dispatchedRuns, ['auto-orgB']);
});

test('an event with an orgId and no userId stays inside that organisation, whatever its provider declares', async () => {
    // No declared scope and not in a hardcoded set: the orgId is all there is to scope by.
    for (const provider of ['never-declared', 'github']) {
        dispatchedRuns.length = 0;
        const runs = await dispatchEvent({ provider, event: 'thing.happened', payload: {}, orgId: 'org-A' });
        await tick();
        assert.strictEqual(runs.length, 1, provider);
        assert.deepStrictEqual(dispatchedRuns, ['auto-orgA'], `${provider}: org B never sees org A's event`);
    }
});

test('github keeps working — the legacy allowlist is not collateral damage', async () => {
    // github dispatches with neither userId nor orgId because its webhook has
    // no installation→org mapping yet. Dropping it here would look like a
    // security fix while silently breaking a shipped feature.
    dispatchedRuns.length = 0;
    const runs = await dispatchEvent({ provider: 'github', event: 'push', payload: {} });
    await tick();
    assert.strictEqual(runs.length, 2);
    assert.deepStrictEqual(dispatchedRuns.sort(), ['auto-orgA', 'auto-orgB']);
});

test('org-scoped dispatch honours the rich filter DSL like every other path', async () => {
    // dispatchOrgScopedEvent used to call the matcher without the DSL wrapper,
    // so any/none/expr/age filters were ignored and the automation fired on
    // events its author had explicitly excluded.
    const store = require.cache[storePath].exports;
    const original = store.getSubscriptionsForProvider;
    store.getSubscriptionsForProvider = async () => [
        { id: 'sub-orgA', automationId: 'auto-orgA', userId: 'user-orgA', filter: { none: [{ kind: 'noisy' }] } },
    ];
    try {
        dispatchedRuns.length = 0;
        await dispatchOrgScopedEvent('acme-org', 'thing.happened', { kind: 'noisy' }, 'org-A');
        await tick();
        assert.deepStrictEqual(dispatchedRuns, [], 'excluded by the filter');

        await dispatchOrgScopedEvent('acme-org', 'thing.happened', { kind: 'real' }, 'org-A');
        await tick();
        assert.deepStrictEqual(dispatchedRuns, ['auto-orgA'], 'anything else still fires');
    } finally {
        store.getSubscriptionsForProvider = original;
    }
});

test('meeting-notes: "Meeting note ready" reaches only the note owner\'s automations, never the org', async () => {
    // Owner-only is the runtime contract (emitMeetingProcessed always passes the
    // owner's userId) and the declaration now says so: `scope: 'user'`. Under the
    // old `scope: 'org'` an event without a userId fanned out to every
    // subscriber in the organisation, so a colleague's automation ran on my note.
    const kbPath = require.resolve('../jobs/kbSourceRefresh');
    const kbBefore = require.cache[kbPath];
    require.cache[kbPath] = /** @type {NodeJS.Module} */ ({ id: kbPath, filename: kbPath, loaded: true, exports: { onMeetingProcessed: async () => {} } });
    USERS['user-colleague'] = { id: 'user-colleague', organizationId: 'org-A' };
    const store = require.cache[storePath].exports;
    const original = store.getSubscriptionsForProvider;
    store.getSubscriptionsForProvider = async () => [
        { id: 'sub-owner', automationId: 'auto-owner', userId: 'user-orgA', filter: { tags: ['klant'] } },
        { id: 'sub-colleague', automationId: 'auto-colleague', userId: 'user-colleague', filter: { tags: ['klant'] } },
    ];
    const payload = { transcriptionId: 't-1', tags: ['klant'], orgId: 'org-A' };
    try {
        assert.strictEqual(require('./triggerSources').getProviderScope('meeting-notes'), 'user');

        dispatchedRuns.length = 0;
        await dispatchEvent({ provider: 'meeting-notes', event: 'meeting.processed', payload, userId: 'user-orgA', orgId: 'org-A' });
        await tick();
        assert.deepStrictEqual(dispatchedRuns, ['auto-owner'], 'only the owner\'s own automation runs');

        dispatchedRuns.length = 0;
        const runs = await dispatchEvent({ provider: 'meeting-notes', event: 'meeting.processed', payload, orgId: 'org-A' });
        await tick();
        assert.deepStrictEqual(runs, [], 'an event that names no owner is dropped, not fanned out to the org');
        assert.deepStrictEqual(dispatchedRuns, []);
    } finally {
        store.getSubscriptionsForProvider = original;
        delete USERS['user-colleague'];
        if (kbBefore) require.cache[kbPath] = kbBefore; else delete require.cache[kbPath];
    }
});

test('a null payload reads as an empty one on every dispatch path: a filter rejects it, nothing throws', async () => {
    const store = require.cache[storePath].exports;
    const original = store.getSubscriptionsForProvider;
    const sub = { id: 'sub-orgA', automationId: 'auto-orgA', userId: 'user-orgA', filter: { nameContains: 'report' } };
    store.getSubscriptionsForProvider = async () => [sub];
    try {
        dispatchedRuns.length = 0;
        assert.deepStrictEqual(await dispatchToSubscription(sub, { provider: 'google-drive', event: 'file.new', payload: null }), []);
        assert.deepStrictEqual(await dispatchToSubscription(sub, { provider: 'nextcloud', event: 'share.created', payload: null }), []);
        assert.deepStrictEqual(await dispatchEvent({ provider: 'google-drive', event: 'file.new', payload: null, userId: 'user-orgA' }), []);
        assert.deepStrictEqual(await dispatchOrgScopedEvent('support', 'ticket.resolved', null, 'org-A'), []);
        await tick();
        assert.deepStrictEqual(dispatchedRuns, []);
    } finally {
        store.getSubscriptionsForProvider = original;
    }
});
