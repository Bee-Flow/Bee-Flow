'use strict';

/**
 * Where the OPAQUE server setup comes from (auth/opaqueServerSetup.mts): the operator's
 * OPAQUE_SERVER_SETUP wins; without it the sealed config row is read, and on a first start one
 * setup is made and stored, so a restart (or a second replica) reads the same one back.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test auth/opaqueServerSetup.test.js
 */

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const opaque = require('@serenity-kit/opaque');
const setup = require('./opaqueServerSetup.mts');

/** A config store in memory with the two calls the setup uses. */
function memoryStore() {
    /** @type {Map<string, string>} */
    const rows = new Map();
    return {
        rows,
        getSecret: async (/** @type {string} */ key) => rows.get(key) ?? null,
        setSecretIfAbsent: async (/** @type {string} */ key, /** @type {string} */ value) => {
            if (!rows.has(key)) rows.set(key, value);
            return rows.get(key) ?? null;
        },
    };
}

beforeEach(async () => {
    await opaque.ready;
    setup.__resetForTests();
});

test('a first start makes one setup and stores it; a restart reads that one back', async () => {
    const store = memoryStore();
    const first = await setup.loadServerSetup({ configStore: store, env: {} });
    assert.equal(setup.setupSource(), 'created');
    assert.equal(store.rows.get(setup.SETUP_CONFIG_KEY), first);

    setup.__resetForTests();
    const again = await setup.loadServerSetup({ configStore: store, env: {} });
    assert.equal(again, first, 'the same setup after a restart');
    assert.equal(setup.setupSource(), 'stored');
});

test('the operator value wins over a stored one', async () => {
    const store = memoryStore();
    store.rows.set(setup.SETUP_CONFIG_KEY, opaque.server.createSetup());
    const operator = opaque.server.createSetup();
    assert.equal(await setup.loadServerSetup({ configStore: store, env: { OPAQUE_SERVER_SETUP: operator } }), operator);
    assert.equal(setup.setupSource(), 'env');
});

test('the stand-in identifier of an unknown name is stable across restarts and differs per name', async () => {
    const store = memoryStore();
    await setup.loadServerSetup({ configStore: store, env: {} });
    const ghost = setup.fakeIdentifier('Nobody@Example.test');
    assert.equal(setup.fakeIdentifier('nobody@example.test'), ghost, 'case does not tell names apart');
    assert.notEqual(setup.fakeIdentifier('someone@example.test'), ghost);

    setup.__resetForTests();
    await setup.loadServerSetup({ configStore: store, env: {} });
    assert.equal(setup.fakeIdentifier('nobody@example.test'), ghost);
});

test('a store that cannot keep the setup is an error, and the next call tries again', async () => {
    const broken = { getSecret: async () => null, setSecretIfAbsent: async () => null };
    await assert.rejects(setup.loadServerSetup({ configStore: broken, env: {} }), /could not be stored/);
    const store = memoryStore();
    assert.ok(await setup.loadServerSetup({ configStore: store, env: {} }));
});
