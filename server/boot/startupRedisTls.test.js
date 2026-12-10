/**
 * The rediss:// certificate policy follows the crypto transition window: boot
 * hands the window to db.js once its start is known (startRedisTlsPolicy), as
 * the phase right after the window starts.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test boot/startupRedisTls.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { startCryptoTransition } = require('./startupCryptoTransition');
const { startRedisTlsPolicy } = require('./startupRedisTls');
const { STARTUP_PHASES } = require('./startupTasks');

test('the window is handed to db.js after its start is known, and the port asks it live', async () => {
    let started = false;
    let open = true;
    const counted = [];
    /** @type {any} */
    let port = null;
    const cryptoTransition = {
        start: async () => { started = true; },
        isFallbackOpen: () => open,
        noteLegacyUse: (/** @type {string} */ kind, /** @type {string} */ detail) => { counted.push(`${kind}:${detail}`); },
    };
    const db = { connectRedisTlsTransition: (/** @type {any} */ p) => { assert.equal(started, true, 'handed in before the start was known'); port = p; } };
    await startRedisTlsPolicy({ cryptoTransition, db });
    assert.ok(port, 'db.js never got the window');
    assert.equal(port.isFallbackOpen(), true);
    open = false;
    assert.equal(port.isFallbackOpen(), false);
    port.noteLegacyUse('redis_tls_unverified', 'redis');
    assert.deepEqual(counted, ['redis_tls_unverified:redis']);
});

test('a failing start is logged, never thrown', async () => {
    await startRedisTlsPolicy({
        cryptoTransition: { start: async () => { throw new Error('no config store'); }, isFallbackOpen: () => true, noteLegacyUse: () => {} },
        db: { connectRedisTlsTransition: () => assert.fail('handed in without a start') },
    });
});

test('it is the boot phase right after the transition window starts', () => {
    const at = STARTUP_PHASES.indexOf(startCryptoTransition);
    assert.ok(at >= 0);
    assert.equal(STARTUP_PHASES[at + 1], startRedisTlsPolicy);
});
