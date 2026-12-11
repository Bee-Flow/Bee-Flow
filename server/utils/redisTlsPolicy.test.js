/**
 * Whether a rediss:// connection verifies the server certificate
 * (utils/redisTlsPolicy.mts, wired in db.js): REDIS_TLS_STRICT=1 always,
 * REDIS_TLS_STRICT=0 never (one warning), unset: once the crypto transition
 * window has closed. During the window an unverified connection is used, with
 * one warning, and counted; after it, an unverified connection that is already
 * up is dropped so its reconnect verifies.
 *
 * Run: cd server && node --test utils/redisTlsPolicy.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createRedisTlsPolicy, redisTlsMode } = require('./redisTlsPolicy.mts');

function recorder() {
    const lines = { warn: /** @type {string[]} */ ([]), error: /** @type {string[]} */ ([]) };
    return { lines, log: { warn: (/** @type {unknown[]} */ ...a) => lines.warn.push(a.join(' ')), error: (/** @type {unknown[]} */ ...a) => lines.error.push(a.join(' ')) } };
}

/** @param {boolean | undefined} authorized */
function client(authorized) {
    const c = { stream: authorized === undefined ? {} : { authorized, authorizationError: authorized ? null : 'SELF_SIGNED_CERT_IN_CHAIN' }, reconnects: 0, disconnect: (/** @type {boolean} */ again) => { if (again) c.reconnects++; } };
    return c;
}

function window(open) {
    const counted = /** @type {string[]} */ ([]);
    return { counted, port: { isFallbackOpen: () => open, noteLegacyUse: (/** @type {string} */ kind) => { counted.push(kind); } } };
}

test('REDIS_TLS_STRICT: 1/true strict, 0/false off, anything else follows the window', () => {
    assert.equal(redisTlsMode({ REDIS_TLS_STRICT: '1' }), 'strict');
    assert.equal(redisTlsMode({ REDIS_TLS_STRICT: 'true' }), 'strict');
    assert.equal(redisTlsMode({ REDIS_TLS_STRICT: '0' }), 'off');
    assert.equal(redisTlsMode({ REDIS_TLS_STRICT: 'FALSE' }), 'off');
    assert.equal(redisTlsMode({}), 'transition');
    assert.equal(redisTlsMode({ REDIS_TLS_STRICT: '' }), 'transition');
});

test('the tls options are read at each connect: lenient while the window is open or unknown, verifying after it', () => {
    const policy = createRedisTlsPolicy({ mode: 'transition', log: recorder().log });
    const tls = policy.tlsOptions();
    // ioredis copies the options into every tls.connect call with Object.assign.
    assert.equal(Object.assign({}, tls).rejectUnauthorized, false, 'before boot read the window it counts as open');
    let open = true;
    policy.connectTransition({ isFallbackOpen: () => open, noteLegacyUse: () => {} });
    assert.equal(Object.assign({}, tls).rejectUnauthorized, false);
    open = false;
    assert.equal(Object.assign({}, tls).rejectUnauthorized, true);
});

test('strict and off ignore the window', () => {
    const strict = createRedisTlsPolicy({ mode: 'strict', log: recorder().log });
    assert.equal(Object.assign({}, strict.tlsOptions()).rejectUnauthorized, true);
    const off = createRedisTlsPolicy({ mode: 'off', log: recorder().log });
    off.connectTransition(window(false).port);
    assert.equal(Object.assign({}, off.tlsOptions()).rejectUnauthorized, false);
});

test('during the window an unverified connection is used, counted each time and warned about once', () => {
    const { lines, log } = recorder();
    const policy = createRedisTlsPolicy({ mode: 'transition', log });
    const { counted, port } = window(true);
    const c = client(false);
    // The first connection comes up before boot knows the window: warned, counted once boot hands it in.
    assert.equal(policy.checkConnection(c), 'unverified_allowed');
    assert.deepEqual(policy.connectTransition(port, [c]), ['unverified_allowed']);
    assert.equal(policy.checkConnection(c), 'unverified_allowed');
    assert.deepEqual(counted, ['redis_tls_unverified', 'redis_tls_unverified']);
    assert.equal(lines.warn.length, 1);
    assert.match(lines.warn[0], /SELF_SIGNED_CERT_IN_CHAIN/);
    assert.match(lines.warn[0], /NODE_EXTRA_CA_CERTS/);
    assert.equal(c.reconnects, 0);
});

test('after the window an unverified connection that is already up is dropped, so its reconnect verifies', () => {
    const { lines, log } = recorder();
    const policy = createRedisTlsPolicy({ mode: 'transition', log });
    const { counted, port } = window(false);
    const c = client(false);
    assert.deepEqual(policy.connectTransition(port, [c, client(true), client(undefined), null]), ['refused', 'verified', 'not_tls', 'not_tls']);
    assert.equal(c.reconnects, 1);
    assert.deepEqual(counted, []);
    assert.equal(lines.error.length, 1);
    assert.match(lines.error[0], /REDIS_TLS_STRICT=0/);
});

test('REDIS_TLS_STRICT=0: unverified is accepted on purpose, with one warning and no count', () => {
    const { lines, log } = recorder();
    const policy = createRedisTlsPolicy({ mode: 'off', log });
    const { counted, port } = window(false);
    policy.connectTransition(port);
    assert.equal(policy.checkConnection(client(false)), 'unverified_allowed');
    assert.equal(policy.checkConnection(client(false)), 'unverified_allowed');
    assert.equal(lines.warn.length, 1);
    assert.match(lines.warn[0], /REDIS_TLS_STRICT=0/);
    assert.deepEqual(counted, []);
});

test('watch(): every connection of the client and of its duplicates is looked at, and boot looks again', () => {
    const { lines, log } = recorder();
    const policy = createRedisTlsPolicy({ mode: 'transition', log });
    const { EventEmitter } = require('node:events');
    /** @param {boolean} authorized */
    const fakeClient = (authorized) => Object.assign(new EventEmitter(), {
        stream: { authorized, authorizationError: authorized ? null : 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' },
        reconnects: 0,
        disconnect(/** @type {boolean} */ again) { if (again) this.reconnects++; },
        duplicate() { return fakeClient(authorized); },
    });
    const shared = policy.watch(fakeClient(false));
    const subscriber = /** @type {any} */ (shared.duplicate());
    shared.emit('connect');
    subscriber.emit('connect');
    assert.equal(lines.warn.length, 1, 'unverified connections are warned about (once) as they come up');
    // The window turns out to be closed: both open connections are dropped so they reconnect verifying.
    assert.deepEqual(policy.connectTransition(window(false).port), ['refused', 'refused']);
    assert.equal(shared.reconnects, 1);
    assert.equal(subscriber.reconnects, 1);
    // A client that ended is no longer looked at.
    subscriber.emit('end');
    assert.deepEqual(policy.connectTransition(window(false).port), ['refused']);
});

test('db.js hands ioredis these options for a rediss:// address, and none for redis://', () => {
    const db = require('../db');
    assert.equal(db._redisOptions('redis://x').tls, undefined);
    const tls = db._redisOptions('rediss://x').tls;
    assert.equal(Object.assign({}, tls).rejectUnauthorized, false, 'the window counts as open before boot read it');
    db.connectRedisTlsTransition({ isFallbackOpen: () => false, noteLegacyUse: () => {} });
    assert.equal(Object.assign({}, tls).rejectUnauthorized, true, 'after the window the certificate is verified');
});
