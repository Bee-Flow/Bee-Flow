// @typecheck strict
/**
 * Transport seal: the client side of an exchange, the same for the browser and the phone.
 *
 * The caller brings the transport (`send`: one HTTP exchange with a JSON body, `fetchKey`: the
 * GET of the server's public key); this file brings the rules. What a caller hands to
 * sealedRequest() as `context` (headers, an abort signal) reaches `send` untouched:
 *
 *   - the public key is fetched once, checked against its key id and kept for a few minutes;
 *   - a 409 `pq_kid_unknown` (the server rotated its key) fetches the key again and sends the
 *     request once more, once;
 *   - a sealed answer is opened, and its status is the one inside the seal;
 *   - a 2xx answer with a body that is NOT sealed is refused: a sealed request is answered sealed.
 *     An error without a seal is passed on as it is (a proxy, a rate limiter or the seal's own
 *     refusal answered before the route could);
 *   - a server that has no key endpoint (404: it predates the seal) is sent the request as it
 *     is, and asked again a few minutes later. Any other failure of the key endpoint is an error:
 *     the request is not sent.
 */

import { b64uDecode } from './codec.mjs';
import { PQ_SEAL_ALG, PqSealError, isSealedResponse, kidOf, openResponse, sealRequest } from './seal.mjs';

/** How long a fetched key is used before the server is asked again (its Cache-Control says the same). */
export const KEY_TTL_MS = 5 * 60_000;

/**
 * @typedef {import('./seal.mjs').RandomBytes} RandomBytes
 * @typedef {{ status: number, body: unknown }} Exchange one HTTP answer: its status and its parsed JSON body (null when there is none)
 * @typedef {(method: string, url: string, body: unknown, context?: any) => Promise<Exchange>} SealedSend
 * @typedef {{
 *   send: SealedSend,
 *   fetchKey: () => Promise<Exchange>,
 *   randomBytes?: RandomBytes,
 *   now?: () => number,
 * }} SealedClientDeps
 * @typedef {Exchange & { sealed: boolean }} SealedExchange `sealed`: did the request go out sealed (and the answer come back sealed, or as an unsealed error)
 */

/**
 * Why the client could not make the exchange. `code`:
 *   key_unavailable    the key endpoint did not answer with a key
 *   bad_key            it answered with something that is not this server's key
 *   unsealed_response  a sealed request was answered 2xx without a seal
 */
export class PqSealClientError extends Error {
    /** @param {'key_unavailable' | 'bad_key' | 'unsealed_response'} code @param {string} message */
    constructor(code, message) {
        super(message);
        this.name = 'PqSealClientError';
        this.code = code;
    }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) => typeof value === 'object' && value !== null;

/**
 * The key in a key endpoint answer, checked: version, algorithm, and the key id is the hash of
 * the key that came with it.
 * @param {unknown} body
 * @returns {{ kid: string, publicKey: Uint8Array }}
 */
export function readKeyAnswer(body) {
    if (!isRecord(body) || body.v !== 1 || body.alg !== PQ_SEAL_ALG || typeof body.kid !== 'string') {
        throw new PqSealClientError('bad_key', 'the server sent no transport seal key this app understands');
    }
    const publicKey = b64uDecode(body.publicKey);
    let kid = null;
    try {
        kid = publicKey ? kidOf(publicKey) : null;
    } catch (err) {
        if (!(err instanceof PqSealError)) throw err;
    }
    if (!publicKey || kid !== body.kid) throw new PqSealClientError('bad_key', 'the transport seal key does not match its id');
    return { kid, publicKey };
}

/**
 * @param {SealedClientDeps} deps
 */
export function createSealedClient(deps) {
    const now = deps.now ?? Date.now;
    /** Decoded keys by key id: a key the server shows again is not decoded and hashed again. @type {Map<string, Uint8Array>} */
    const keys = new Map();
    /** @type {{ kid: string, publicKey: Uint8Array } | null} */
    let current = null;
    let currentUntil = 0;
    let noSealUntil = 0;
    /** @type {Promise<{ kid: string, publicKey: Uint8Array } | null> | null} */
    let loading = null;

    /** @returns {Promise<{ kid: string, publicKey: Uint8Array } | null>} null: this server has no seal */
    async function loadKey() {
        const answer = await deps.fetchKey();
        if (answer.status === 404) {
            current = null;
            noSealUntil = now() + KEY_TTL_MS;
            return null;
        }
        if (answer.status !== 200) throw new PqSealClientError('key_unavailable', `the transport seal key is unavailable (HTTP ${answer.status})`);
        const kid = isRecord(answer.body) && typeof answer.body.kid === 'string' ? answer.body.kid : '';
        const known = keys.get(kid);
        const key = known && isRecord(answer.body) && answer.body.v === 1 && answer.body.alg === PQ_SEAL_ALG
            ? { kid, publicKey: known }
            : readKeyAnswer(answer.body);
        if (keys.size >= 8) keys.clear();
        keys.set(key.kid, key.publicKey);
        current = key;
        currentUntil = now() + KEY_TTL_MS;
        noSealUntil = 0;
        return key;
    }

    /** @param {boolean} fresh ask the server even when a key is in hand */
    function currentKey(fresh) {
        if (!fresh && current && now() < currentUntil) return Promise.resolve(current);
        if (!fresh && now() < noSealUntil) return Promise.resolve(null);
        loading ??= loadKey().finally(() => { loading = null; });
        return loading;
    }

    /**
     * One exchange on a sealed route: the answer as the server meant it, opened.
     * @param {string} routeId an id of routes.mjs
     * @param {string} method
     * @param {string} url
     * @param {unknown} body the JSON body, before sealing
     * @param {unknown} [context] passed to `send` as it is
     * @returns {Promise<SealedExchange>}
     */
    async function sealedRequest(routeId, method, url, body, context) {
        for (let attempt = 0; ; attempt++) {
            const key = await currentKey(attempt > 0);
            if (!key) return { ...(await deps.send(method, url, body, context)), sealed: false };
            const { wire, resKey } = sealRequest({ routeId, kid: key.kid, publicKey: key.publicKey, body, now: now(), randomBytes: deps.randomBytes });
            const answer = await deps.send(method, url, wire, context);
            if (isSealedResponse(answer.body)) {
                const opened = openResponse({ routeId, kid: key.kid, resKey, wire: answer.body });
                resKey.fill(0);
                return { status: opened.status, body: opened.body, sealed: true };
            }
            resKey.fill(0);
            const code = isRecord(answer.body) ? answer.body.code : undefined;
            if (answer.status === 409 && code === 'pq_kid_unknown' && attempt === 0) continue;
            if (answer.status >= 200 && answer.status < 300 && answer.body !== null && answer.body !== undefined) {
                throw new PqSealClientError('unsealed_response', 'the server answered a sealed request without a seal');
            }
            return { status: answer.status, body: answer.body, sealed: true };
        }
    }

    /** Forget the key in hand (sign-out, another server). */
    function forgetKey() {
        current = null;
        currentUntil = 0;
        noSealUntil = 0;
        keys.clear();
    }

    return { sealedRequest, forgetKey };
}
