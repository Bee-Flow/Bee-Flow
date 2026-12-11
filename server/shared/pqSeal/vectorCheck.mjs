// @typecheck strict
/**
 * Transport seal: replay the recorded exchanges of vectors.json and say what differs.
 *
 * The tests of the server, the browser and the phone each call this on their own copy of the
 * code and of the file, so "all three produce and open the same bytes" is one check, run three
 * times. No test framework in here: the answer is a list of problems, empty when all is well.
 */

import { b64uDecode } from './codec.mjs';
import { PQ_SEAL_ALG, PqSealError, generateKeyPair, openRequest, openResponse, sealRequest, sealResponse } from './seal.mjs';

/**
 * @typedef {{ name: string, routeId: string, now: number, body: unknown, kemRandom: string, requestIv: string,
 *   request: import('./seal.mjs').SealedRequest, status: number, answer: unknown, responseIv: string,
 *   response: import('./seal.mjs').SealedResponse }} VectorCase
 * @typedef {{ v: number, alg: string, seed: string, kid: string, recipient: string, cases: VectorCase[] }} Vectors
 */

/** @param {string} text @returns {Uint8Array} */
function unhex(text) {
    const out = new Uint8Array(text.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(text.slice(i * 2, i * 2 + 2), 16);
    return out;
}

const same = (/** @type {unknown} */ a, /** @type {unknown} */ b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * @param {VectorCase} c @param {import('./seal.mjs').PqSealKeyPair} pair
 * @returns {string[]}
 */
function checkCase(c, pair) {
    /** @type {string[]} */
    const problems = [];
    const queue = [unhex(c.kemRandom), unhex(c.requestIv)];
    const sealed = sealRequest({
        routeId: c.routeId, kid: pair.kid, publicKey: pair.publicKey, body: c.body, now: c.now,
        randomBytes: () => /** @type {Uint8Array} */ (queue.shift()),
    });
    if (!same(sealed.wire, c.request)) problems.push(`${c.name}: sealing gives another request`);

    const opened = openRequest({ routeId: c.routeId, secretKey: pair.secretKey, wire: c.request });
    if (opened.ts !== c.now || !same(opened.body, c.body)) problems.push(`${c.name}: the recorded request opens to another body`);

    const response = sealResponse({ routeId: c.routeId, kid: pair.kid, resKey: opened.resKey, status: c.status, body: c.answer, randomBytes: () => unhex(c.responseIv) });
    if (!same(response, c.response)) problems.push(`${c.name}: sealing gives another response`);

    const answer = openResponse({ routeId: c.routeId, kid: pair.kid, resKey: sealed.resKey, wire: c.response });
    if (answer.status !== c.status || !same(answer.body, c.answer)) problems.push(`${c.name}: the recorded response opens to another answer`);

    // The route id is part of the keys: the same bytes do not open on another route.
    try {
        openRequest({ routeId: `${c.routeId}.other`, secretKey: pair.secretKey, wire: c.request });
        problems.push(`${c.name}: the request opens on another route`);
    } catch (err) {
        if (!(err instanceof PqSealError) || err.code !== 'auth_failed') problems.push(`${c.name}: another route fails with ${String(err)}`);
    }
    return problems;
}

/**
 * Replay every case; the list of problems is empty when this code and the file agree.
 * @param {Vectors} vectors
 * @returns {string[]}
 */
export function checkVectors(vectors) {
    if (vectors.v !== 1 || vectors.alg !== PQ_SEAL_ALG) return ['the vectors are of another version'];
    const pair = generateKeyPair({ seed: unhex(vectors.seed) });
    const recipient = b64uDecode(vectors.recipient);
    if (pair.kid !== vectors.kid || !recipient || !same(Array.from(recipient), Array.from(pair.publicKey))) {
        return ['the seed gives another key pair'];
    }
    if (!Array.isArray(vectors.cases) || vectors.cases.length === 0) return ['the vectors hold no cases'];
    return vectors.cases.flatMap((c) => {
        try {
            return checkCase(c, pair);
        } catch (err) {
            return [`${c.name}: ${String(err)}`];
        }
    });
}
