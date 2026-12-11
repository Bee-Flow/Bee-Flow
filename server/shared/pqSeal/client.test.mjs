import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    KEY_TTL_MS, PQ_SEAL_ALG, PqSealClientError, b64uEncode, createSealedClient, generateKeyPair,
    isSealedRequest, openRequest, readKeyAnswer, sealResponse,
} from './index.mjs';

const ROUTE = 'auth.admin-login';
const first = generateKeyPair({ seed: new Uint8Array(32).fill(1) });
const second = generateKeyPair({ seed: new Uint8Array(32).fill(2) });

/** @param {{ kid: string, publicKey: Uint8Array }} pair */
const keyAnswer = (pair) => ({ status: 200, body: { v: 1, alg: PQ_SEAL_ALG, kid: pair.kid, publicKey: b64uEncode(pair.publicKey), previousKid: null } });

/**
 * A server double: answers sealed requests with `handler`'s answer, sealed, under the key pair
 * it currently holds; anything it cannot open is a 409.
 * @param {(body: unknown) => { status: number, body: unknown }} handler
 */
function fakeServer(handler = (body) => ({ status: 200, body: { echo: body } })) {
    const state = {
        pair: first,
        keyFetches: 0,
        /** @type {Array<{ method: string, url: string, body: unknown }>} */
        requests: [],
        /** @type {null | (() => { status: number, body: unknown })} */
        keyOverride: null,
        /** @type {null | ((body: unknown) => { status: number, body: unknown })} */
        sendOverride: null,
    };
    const deps = {
        fetchKey: async () => {
            state.keyFetches += 1;
            return state.keyOverride ? state.keyOverride() : keyAnswer(state.pair);
        },
        send: async (/** @type {string} */ method, /** @type {string} */ url, /** @type {unknown} */ body) => {
            state.requests.push({ method, url, body });
            if (state.sendOverride) return state.sendOverride(body);
            if (!isSealedRequest(body)) return { status: 200, body: { plain: body } };
            if (body.kid !== state.pair.kid) return { status: 409, body: { error: 'Unknown key', code: 'pq_kid_unknown' } };
            const opened = openRequest({ routeId: ROUTE, secretKey: state.pair.secretKey, wire: body });
            const answer = handler(opened.body);
            return {
                status: answer.status,
                body: sealResponse({ routeId: ROUTE, kid: opened.kid, resKey: opened.resKey, status: answer.status, body: answer.body }),
            };
        },
    };
    return { state, deps };
}

test('a sealed request goes out sealed and its answer comes back opened', async () => {
    const { state, deps } = fakeServer();
    const client = createSealedClient(deps);
    const body = { username: 'ada', password: 'correct-horse-battery-staple' };
    const answer = await client.sealedRequest(ROUTE, 'POST', '/auth/admin-login', body);
    assert.deepEqual(answer, { status: 200, body: { echo: body }, sealed: true });
    assert.equal(state.requests.length, 1);
    assert.equal(isSealedRequest(state.requests[0].body), true);
    assert.ok(!JSON.stringify(state.requests[0].body).includes('correct-horse'));
});

test('the status of a sealed answer is the one inside the seal', async () => {
    const { deps } = fakeServer(() => ({ status: 401, body: { error: 'Invalid credentials', code: 'invalid_credentials' } }));
    const answer = await createSealedClient(deps).sealedRequest(ROUTE, 'POST', '/x', {});
    assert.equal(answer.status, 401);
    assert.deepEqual(answer.body, { error: 'Invalid credentials', code: 'invalid_credentials' });
});

test('the key is fetched once and used until it is five minutes old', async () => {
    const { state, deps } = fakeServer();
    let now = 1_000_000;
    const client = createSealedClient({ ...deps, now: () => now });
    await Promise.all([client.sealedRequest(ROUTE, 'POST', '/x', { n: 1 }), client.sealedRequest(ROUTE, 'POST', '/x', { n: 2 })]);
    await client.sealedRequest(ROUTE, 'POST', '/x', { n: 3 });
    assert.equal(state.keyFetches, 1, 'two calls at once share one fetch');
    now += KEY_TTL_MS;
    await client.sealedRequest(ROUTE, 'POST', '/x', { n: 4 });
    assert.equal(state.keyFetches, 2);
});

test('409 pq_kid_unknown fetches the key again and sends the request once more', async () => {
    const { state, deps } = fakeServer();
    const client = createSealedClient(deps);
    await client.sealedRequest(ROUTE, 'POST', '/x', { n: 1 });
    state.pair = second; // the server rotated, and the grace of the old key is over
    const answer = await client.sealedRequest(ROUTE, 'POST', '/x', { n: 2 });
    assert.deepEqual(answer, { status: 200, body: { echo: { n: 2 } }, sealed: true });
    assert.equal(state.keyFetches, 2);
    assert.equal(state.requests.length, 3, 'the first send, the refused one and the retry');
});

test('a second 409 is passed on instead of trying for ever', async () => {
    const { state, deps } = fakeServer();
    state.sendOverride = () => ({ status: 409, body: { error: 'Unknown key', code: 'pq_kid_unknown' } });
    const answer = await createSealedClient(deps).sealedRequest(ROUTE, 'POST', '/x', {});
    assert.equal(answer.status, 409);
    assert.equal(state.requests.length, 2);
    assert.equal(state.keyFetches, 2);
});

test('an error without a seal is passed on; a success without a seal is refused', async () => {
    const { state, deps } = fakeServer();
    const client = createSealedClient(deps);
    state.sendOverride = () => ({ status: 429, body: { error: 'Too many requests' } });
    assert.deepEqual(await client.sealedRequest(ROUTE, 'POST', '/x', {}), { status: 429, body: { error: 'Too many requests' }, sealed: true });
    state.sendOverride = () => ({ status: 204, body: null });
    assert.equal((await client.sealedRequest(ROUTE, 'POST', '/x', {})).status, 204);
    state.sendOverride = () => ({ status: 200, body: { success: true } });
    await assert.rejects(client.sealedRequest(ROUTE, 'POST', '/x', {}), (err) => err instanceof PqSealClientError && err.code === 'unsealed_response');
});

test('a server without the key endpoint gets the request as it is, and is asked again later', async () => {
    const { state, deps } = fakeServer();
    let now = 5_000_000;
    state.keyOverride = () => ({ status: 404, body: { error: 'Not found' } });
    const client = createSealedClient({ ...deps, now: () => now });
    const answer = await client.sealedRequest(ROUTE, 'POST', '/x', { n: 1 });
    assert.deepEqual(answer, { status: 200, body: { plain: { n: 1 } }, sealed: false });
    await client.sealedRequest(ROUTE, 'POST', '/x', { n: 2 });
    assert.equal(state.keyFetches, 1, 'not asked for every request');

    state.keyOverride = null; // the server was upgraded
    now += KEY_TTL_MS;
    assert.equal((await client.sealedRequest(ROUTE, 'POST', '/x', { n: 3 })).sealed, true);
});

test('a key endpoint that fails, or sends another key than its id says, stops the request', async () => {
    const { state, deps } = fakeServer();
    const client = createSealedClient(deps);
    state.keyOverride = () => ({ status: 503, body: null });
    await assert.rejects(client.sealedRequest(ROUTE, 'POST', '/x', {}), (err) => err instanceof PqSealClientError && err.code === 'key_unavailable');
    state.keyOverride = () => ({ status: 200, body: { ...keyAnswer(first).body, kid: second.kid } });
    await assert.rejects(client.sealedRequest(ROUTE, 'POST', '/x', {}), (err) => err instanceof PqSealClientError && err.code === 'bad_key');
    assert.equal(state.requests.length, 0, 'nothing was sent');

    for (const body of [null, {}, { ...keyAnswer(first).body, v: 2 }, { ...keyAnswer(first).body, alg: 'other' }, { ...keyAnswer(first).body, publicKey: 'AAAA' }]) {
        assert.throws(() => readKeyAnswer(body), (err) => err instanceof PqSealClientError && err.code === 'bad_key');
    }
    assert.equal(readKeyAnswer(keyAnswer(first).body).kid, first.kid);
});

test('the context of a call reaches the transport untouched', async () => {
    const { deps } = fakeServer();
    /** @type {unknown[]} */
    const seen = [];
    const client = createSealedClient({ ...deps, send: (method, url, body, context) => { seen.push(context); return deps.send(method, url, body); } });
    const context = { headers: { 'X-Test': '1' } };
    await client.sealedRequest(ROUTE, 'POST', '/x', {}, context);
    assert.deepEqual(seen, [context]);
});

test('forgetKey drops the key in hand', async () => {
    const { state, deps } = fakeServer();
    const client = createSealedClient(deps);
    await client.sealedRequest(ROUTE, 'POST', '/x', {});
    client.forgetKey();
    await client.sealedRequest(ROUTE, 'POST', '/x', {});
    assert.equal(state.keyFetches, 2);
});
