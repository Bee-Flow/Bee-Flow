// @typecheck strict
/**
 * The crypto transition window: the start is written once, the window closes after
 * CRYPTO_FALLBACK_DAYS (0: never), counters reach the store as an atomic add, and each notice
 * goes out once per organisation.
 *
 * Run: node --test security/cryptoTransition.test.js
 */

'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const transition = require('./cryptoTransition.mts');

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-08T10:00:00.000Z');

/** An in-memory stand-in for the stores the module talks to. */
function fakes() {
    /** @type {Map<string, unknown>} */
    const config = new Map();
    /** @type {Set<string>} */
    const claimed = new Set();
    /** @type {Array<{ orgId: string, title: string, message: string, category: string }>} */
    const sent = [];
    /** @type {string[]} */
    const warnings = [];
    let failWrites = 0;
    return {
        config, claimed, sent, warnings,
        failNextWrites(/** @type {number} */ n) { failWrites = n; },
        deps: {
            config: {
                getConfigFresh: async (/** @type {string} */ key) => structuredClone(config.get(key) ?? null),
                mutateConfig: async (/** @type {string} */ key, /** @type {(current: unknown) => unknown} */ mutator) => {
                    if (failWrites > 0) { failWrites -= 1; throw new Error('store down'); }
                    // Stored as JSON, like the real store: what comes back is a copy.
                    const next = JSON.parse(JSON.stringify(mutator(structuredClone(config.get(key) ?? null))));
                    config.set(key, next);
                    return next;
                },
            },
            claims: {
                markNotified: async (/** @type {string} */ orgId, /** @type {string} */ kind, /** @type {string} */ id, /** @type {string} */ offset) => {
                    const k = [orgId, kind, id, offset].join('#');
                    if (claimed.has(k)) return false;
                    claimed.add(k);
                    return true;
                },
            },
            notices: {
                notify: async (/** @type {string} */ orgId, /** @type {{ title: string, message: string, category: string }} */ notice) => {
                    sent.push({ orgId, ...notice });
                    return 1;
                },
            },
            orgs: { getAllOrganizations: async () => [{ id: 'org-a' }, { id: 'org-b' }] },
            log: { warn: (/** @type {unknown[]} */ ...args) => { warnings.push(args.join(' ')); }, info: () => {} },
        },
    };
}

/** @type {ReturnType<typeof fakes>} */
let f;
let now = T0;

beforeEach(() => {
    f = fakes();
    now = T0;
    delete process.env.CRYPTO_FALLBACK_DAYS;
    transition.__resetForTests(f.deps);
    transition.__setClockForTests(() => now);
});

afterEach(async () => {
    await transition.stop();
    transition.__resetForTests(null);
    delete process.env.CRYPTO_FALLBACK_DAYS;
});

test('before start() the start is unknown and the fallback counts as open', () => {
    assert.equal(transition.startedAt(), null);
    assert.equal(transition.fallbackEndsAt(), null);
    assert.equal(transition.isFallbackOpen(), true);
    assert.equal(transition.isFallbackOpen(T0 + 1000 * DAY), true);
});

test('start() writes the start once; a later start (a restart, a second replica) reads the same date', async () => {
    await transition.start();
    assert.equal(transition.startedAt()?.toISOString(), '2026-12-08T10:00:00.000Z');
    assert.equal(f.config.get(transition.STARTED_AT_KEY), '2026-12-08T10:00:00.000Z');

    await transition.stop();
    transition.__resetForTests(f.deps);
    now = T0 + 10 * DAY;
    transition.__setClockForTests(() => now);
    await transition.start();
    assert.equal(transition.startedAt()?.toISOString(), '2026-12-08T10:00:00.000Z', 'never overwritten');
    assert.equal(f.config.get(transition.STARTED_AT_KEY), '2026-12-08T10:00:00.000Z');
});

test('the window is open for 60 days by default and closed from the 60th day on', async () => {
    await transition.start();
    assert.equal(transition.fallbackDays(), 60);
    assert.equal(transition.fallbackEndsAt()?.toISOString(), '2027-02-06T10:00:00.000Z');
    assert.equal(transition.isFallbackOpen(T0), true);
    assert.equal(transition.isFallbackOpen(T0 + 60 * DAY - 1), true);
    assert.equal(transition.isFallbackOpen(T0 + 60 * DAY), false);
    now = T0 + 61 * DAY;
    assert.equal(transition.isFallbackOpen(), false, 'the default now is the injected clock');
});

test('CRYPTO_FALLBACK_DAYS sets the length, and 0 means the window never closes', async () => {
    await transition.start();
    process.env.CRYPTO_FALLBACK_DAYS = '7';
    assert.equal(transition.isFallbackOpen(T0 + 7 * DAY - 1), true);
    assert.equal(transition.isFallbackOpen(T0 + 7 * DAY), false);

    process.env.CRYPTO_FALLBACK_DAYS = '0';
    assert.equal(transition.fallbackEndsAt(), null);
    assert.equal(transition.isFallbackOpen(T0 + 10_000 * DAY), true);
});

test('noteLegacyUse counts per kind and detail, and a flush adds to what is stored', async () => {
    await transition.start();
    transition.noteLegacyUse('unsealed_request', 'auth.admin-login|android|1.4.0');
    transition.noteLegacyUse('unsealed_request', 'auth.admin-login|android|1.4.0');
    transition.noteLegacyUse('unsealed_request', { routeId: 'auth.signup', client: 'web', version: undefined });
    transition.noteLegacyUse('legacy_envelope_read', 'message.content');
    transition.noteLegacyUse('legacy_password_login');
    // @ts-expect-error an unknown kind is ignored, not counted and not thrown
    transition.noteLegacyUse('something_else', 'x');

    const before = await transition.counters();
    assert.equal(before.unsealed_request.total, 3, 'unflushed counts are part of the answer');
    assert.equal(f.config.has(transition.COUNTERS_KEY), false, 'nothing is written by counting');

    await transition.flush();
    const stored = /** @type {any} */ (f.config.get(transition.COUNTERS_KEY));
    assert.deepEqual(stored.unsealed_request, {
        total: 3,
        byDetail: { 'auth.admin-login|android|1.4.0': 2, 'auth.signup|web|-': 1 },
    });
    assert.deepEqual(stored.legacy_envelope_read, { total: 1, byDetail: { 'message.content': 1 } });
    assert.deepEqual(stored.legacy_password_login, { total: 1, byDetail: { '(none)': 1 } });

    // Another replica flushed meanwhile; this one adds, it does not overwrite.
    stored.unsealed_request.total += 10;
    stored.unsealed_request.byDetail['auth.setup|web|-'] = 10;
    transition.noteLegacyUse('unsealed_request', 'auth.signup|web|-');
    await transition.flush();
    const after = await transition.counters();
    assert.equal(after.unsealed_request.total, 14);
    assert.equal(after.unsealed_request.byDetail['auth.setup|web|-'], 10);
    assert.equal(after.unsealed_request.byDetail['auth.signup|web|-'], 2);
});

test('a flush that fails keeps the counts for the next one', async () => {
    await transition.start();
    transition.noteLegacyUse('fallback_key_read', 'connector');
    f.failNextWrites(1);
    await transition.flush();
    assert.equal(f.config.has(transition.COUNTERS_KEY), false);
    assert.equal(f.warnings.length, 1);
    transition.noteLegacyUse('fallback_key_read', 'connector');
    await transition.flush();
    assert.equal((await transition.counters()).fallback_key_read.byDetail.connector, 2);
});

test('details are free text: control characters go, length and number are capped, no inherited name is hit', async () => {
    await transition.start();
    transition.noteLegacyUse('legacy_search_key', `a\u0000b\n${'x'.repeat(500)}`);
    transition.noteLegacyUse('legacy_search_key', '__proto__');
    for (let i = 0; i < 300; i++) transition.noteLegacyUse('missing_pqs', `module-${i}`);
    await transition.flush();
    const snapshot = await transition.counters();
    const keys = Object.keys(snapshot.legacy_search_key.byDetail);
    assert.equal(keys.length, 2);
    assert.ok(keys.every((k) => k.length <= 120 && !/[\u0000-\u001f]/.test(k)));
    assert.equal(snapshot.legacy_search_key.byDetail.__proto__, 1);
    assert.equal(snapshot.missing_pqs.total, 300);
    assert.equal(Object.keys(snapshot.missing_pqs.byDetail).length, 201, '200 details and the rest under one name');
    assert.equal(snapshot.missing_pqs.byDetail['(other)'], 100);
});

test('the started notice goes to every organisation once, with the end date and the totals', async () => {
    transition.noteLegacyUse('unsealed_request', 'auth.admin-login|web|-');
    await transition.start();
    assert.deepEqual(f.sent.map((n) => n.orgId).sort(), ['default', 'org-a', 'org-b']);
    assert.ok(f.sent.every((n) => n.title === 'Encryption upgrade started'));
    assert.match(f.sent[0].message, /until 2027-02-06/);
    assert.match(f.sent[0].message, /1 requests without the transport seal/);

    assert.equal(await transition.sendDueNotices(), 0, 'a second pass sends nothing');
    assert.equal(f.sent.length, 3);
});

test('14 days before the end the ending notice is due, after the end the ended notice, each once', async () => {
    await transition.start();
    f.sent.length = 0;

    assert.deepEqual(transition.dueNotices(T0 + 20 * DAY), []);
    assert.deepEqual(transition.dueNotices(T0 + 46 * DAY), ['crypto_transition_ending']);
    assert.deepEqual(transition.dueNotices(T0 + 60 * DAY), ['crypto_transition_ended']);
    assert.deepEqual(transition.dueNotices(T0 + 80 * DAY), [], 'two weeks after the end nobody is told any more');

    now = T0 + 50 * DAY;
    assert.equal(await transition.sendDueNotices(), 3);
    assert.equal(await transition.sendDueNotices(), 0);
    assert.ok(f.sent.every((n) => /older apps stop working soon/.test(n.title) && /2027-02-06/.test(n.message)));

    f.sent.length = 0;
    now = T0 + 60 * DAY + 1;
    assert.equal(await transition.sendDueNotices(), 3);
    assert.ok(f.sent.every((n) => n.title === 'Encryption upgrade completed'));
});

test('a window without an end sends the started notice only; a short window skips the ending notice', async () => {
    process.env.CRYPTO_FALLBACK_DAYS = '0';
    await transition.start();
    assert.match(f.sent[0].message, /no end date is set/);
    assert.deepEqual(transition.dueNotices(T0 + 5 * DAY), ['crypto_transition_started']);
    assert.deepEqual(transition.dueNotices(T0 + 500 * DAY), []);

    process.env.CRYPTO_FALLBACK_DAYS = '10';
    assert.deepEqual(transition.dueNotices(T0 + 5 * DAY), ['crypto_transition_started']);
    assert.deepEqual(transition.dueNotices(T0 + 10 * DAY), ['crypto_transition_ended']);
});

test('a store that is down at boot leaves the window open and is tried again', async () => {
    f.failNextWrites(1);
    await transition.start();
    assert.equal(transition.startedAt(), null);
    assert.equal(transition.isFallbackOpen(T0 + 1000 * DAY), true);
    assert.equal(f.warnings.length, 1);
});

test('the boot phase starts the window, and it is one of the startup phases', () => {
    const { STARTUP_PHASES } = require('../boot/startupTasks');
    const { startCryptoTransition } = require('../boot/startupCryptoTransition');
    assert.ok(STARTUP_PHASES.includes(startCryptoTransition));
    /** @type {unknown[]} */
    const calls = [];
    const notices = { notify: async () => 0 };
    startCryptoTransition({ cryptoTransition: { start: (options) => { calls.push(options.notices); } }, notices });
    assert.deepEqual(calls, [notices], 'boot hands the notifier in');
});
