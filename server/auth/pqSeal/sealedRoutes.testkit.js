// @typecheck
/**
 * Support for the tests of the routes that carry the transport seal (`pqSeal('<route id>')`):
 * the client side of an exchange over a test's own way of calling the server, a clock the seal
 * and the crypto transition window both read, and the counters of unsealed requests.
 *
 * The client is the shared one the browser and the phone run (shared/pqSeal/client.mjs), so a
 * test that goes through `sealedClient` makes the exchange end to end.
 *
 * Not a test file: required by sealedRoutes.test.js here and journeys/sealedRoutes.journey.test.js.
 */

'use strict';

const transition = require('../../security/cryptoTransition.mts');
const { __setDepsForTests } = require('./middleware.mts');
const {
    PQ_SEAL_ALG, b64uEncode, createSealedClient, generateKeyPair, isSealedRequest, isSealedResponse, openResponse, sealRequest,
} = require('../../shared/pqSeal/index.mjs');

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-08T10:00:00.000Z');
/** What a current client names itself with on a sealed route. */
const CLIENT_HEADERS = Object.freeze({ 'x-beeflow-client': 'web', 'x-beeflow-client-version': '1.2.3' });

/** @typedef {{ error?: string, code?: string, [key: string]: unknown }} AnswerBody what a route answers with: a refusal names its `error` and `code` */
/** @typedef {{ status: number, body: AnswerBody, text?: string }} Answer */
/** @typedef {(method: string, url: string, opts: { body?: unknown, headers?: Record<string, string> }) => Promise<Answer>} Call */

/**
 * The time the seal on every mounted route reads (the age of a sealed request, and whether the
 * transition window is still open), and the same time for the window itself. `key` puts a fixed
 * key pair under the routes instead of the stored keyring, for a test without a database.
 * @param {{ key?: boolean }} [opts]
 */
function sealClock({ key = false } = {}) {
    const clock = { now: T0 };
    const pair = key ? generateKeyPair({ seed: new Uint8Array(32).fill(9) }) : null;
    transition.__setClockForTests(() => clock.now);
    __setDepsForTests({
        now: () => clock.now,
        ...(pair ? { secretKeyFor: async (/** @type {string} */ kid) => (kid === pair.kid ? pair.secretKey.slice() : null) } : {}),
    });
    return {
        clock,
        pair,
        /** What GET /auth/pq/key answers for the fixed pair. */
        keyAnswer: pair ? { v: 1, alg: PQ_SEAL_ALG, kid: pair.kid, publicKey: b64uEncode(pair.publicKey), previousKid: null } : null,
        /** Move to a moment after the window that started at T0 closed (60 days by default). */
        afterWindow() { clock.now = T0 + 61 * DAY; },
        backInWindow() { clock.now = T0; },
        restore() {
            __setDepsForTests(null);
            transition.__setClockForTests(null);
        },
    };
}

/**
 * The transition window over a config store in memory, started at the clock's time. For a test
 * without a database; a test with one calls `transition.start()` on the real store.
 */
async function memoryWindow() {
    /** @type {Map<string, unknown>} */
    const config = new Map();
    /** A copy of what is stored, so neither side holds the other's object. @param {string} key */
    const stored = (key) => structuredClone(config.get(key) ?? null);
    transition.__resetForTests({
        config: {
            getConfigFresh: async (key) => stored(key),
            mutateConfig: async (key, mutator) => {
                config.set(key, mutator(stored(key)));
                return stored(key);
            },
        },
        log: { warn() {}, info() {} },
    });
    return {
        start: () => transition.start(),
        async close() {
            await transition.stop();
            transition.__resetForTests(null);
        },
    };
}

/** How many unsealed requests were counted for a route, by `<client>|<version>`. @param {string} routeId */
async function unsealedCounts(routeId) {
    const { byDetail } = (await transition.counters()).unsealed_request;
    /** @type {Record<string, number>} */
    const out = {};
    for (const [detail, n] of Object.entries(byDetail)) {
        if (detail.startsWith(`${routeId}|`)) out[detail.slice(routeId.length + 1)] = n;
    }
    return out;
}

/**
 * The shared client over `call`. `wire` keeps what crossed: every body sent and every answer as
 * it arrived, so a test can show that nothing readable was in either.
 * @param {{ call: Call, now: () => number, keyAnswer?: unknown, headers?: Record<string, string> }} opts
 *   `keyAnswer`: the key endpoint's answer, for a server that is not asked; otherwise GET /auth/pq/key.
 */
function sealedClient({ call, now, keyAnswer, headers = CLIENT_HEADERS }) {
    /** @type {{ sent: unknown[], received: unknown[] }} */
    const wire = { sent: [], received: [] };
    const client = createSealedClient({
        now,
        fetchKey: async () => (keyAnswer ? { status: 200, body: keyAnswer } : call('GET', '/auth/pq/key', {})),
        send: async (method, url, body) => {
            wire.sent.push(body);
            const res = await call(method, url, { body, headers });
            wire.received.push(res.body);
            return { status: res.status, body: res.body };
        },
    });
    return {
        wire,
        /** @param {string} routeId @param {string} method @param {string} url @param {unknown} body */
        request: (routeId, method, url, body) => client.sealedRequest(routeId, method, url, body),
        /** Everything that crossed, as text. */
        wireText: () => JSON.stringify([wire.sent, wire.received]),
        /** Did every request and every answer with a body cross sealed? */
        allSealed: () => wire.sent.every((b) => isSealedRequest(b)) && wire.received.every((b) => b === null || isSealedResponse(b)),
    };
}

/**
 * One sealed request by hand, to a fixed key: the answer as it arrived and, when it arrived
 * sealed, opened.
 * @param {{ call: Call, pair: { kid: string, publicKey: Uint8Array }, now: number, routeId: string, method: string, url: string, body: unknown, headers?: Record<string, string> }} o
 */
async function rawSealed({ call, pair, now, routeId, method, url, body, headers = CLIENT_HEADERS }) {
    const { wire, resKey } = sealRequest({ routeId, kid: pair.kid, publicKey: pair.publicKey, body, now });
    const res = await call(method, url, { body: wire, headers });
    const sealed = isSealedResponse(res.body);
    const opened = sealed ? openResponse({ routeId, kid: pair.kid, resKey, wire: res.body }) : null;
    return { res, sealed, opened: opened && { status: opened.status, body: /** @type {AnswerBody} */ (opened.body ?? {}) } };
}

module.exports = { DAY, T0, CLIENT_HEADERS, sealClock, memoryWindow, unsealedCounts, sealedClient, rawSealed };
