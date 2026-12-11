/**
 * The phone's side of a sealed exchange (createPqSeal), against a server in
 * miniature: it holds a key pair, shows the public half on the key endpoint
 * and answers a sealed request with a sealed answer. The transport is handed
 * in, so nothing is replaced: the exchange rules and the seal run for real.
 * The `sealed` option of the API client is covered in client.test.ts.
 */

import { createPqSeal } from './pqSeal';
import type { SealContext } from './pqSeal';
import { b64uEncode, generateKeyPair, isSealedRequest, openRequest, sealResponse } from '../crypto/pqSeal';

const ROUTE = 'auth.admin-login';
const BODY = { username: 'ada', password: 'correct-horse-battery-staple' };

interface Sent {
    method: string;
    url: string;
    body: unknown;
    context?: SealContext;
}

/** The fake server: `reply` is what the route answers once the request is opened. */
function serve(reply: (body: unknown) => { status: number; body: unknown } = (body) => ({ status: 200, body: { echoed: body } })) {
    let pair = generateKeyPair();
    let base = 'https://bee.example';
    const sent: Sent[] = [];
    const seal = createPqSeal({
        keyUrl: () => `${base}/auth/pq/key`,
        send: async (method, url, body, context) => {
            sent.push({ method, url, body, context });
            if (url.endsWith('/auth/pq/key')) {
                return { status: 200, body: { v: 1, alg: 'QSF-ML-KEM-1024-P-384', kid: pair.kid, publicKey: b64uEncode(pair.publicKey), previousKid: null } };
            }
            if (!isSealedRequest(body)) return { status: 400, body: { error: 'This request must be sealed', code: 'pq_seal_invalid' } };
            if (body.kid !== pair.kid) return { status: 409, body: { error: 'Unknown key', code: 'pq_kid_unknown' } };
            const opened = openRequest({ routeId: ROUTE, secretKey: pair.secretKey, wire: body });
            const answer = reply(opened.body);
            return { status: 200, body: sealResponse({ routeId: ROUTE, kid: opened.kid, resKey: opened.resKey, ...answer }) };
        },
    });
    return {
        sent,
        login: (context?: SealContext) => seal.sealedRequest({ routeId: ROUTE, method: 'POST', url: `${base}/auth/admin-login`, body: BODY, context }),
        forgetKey: () => seal.forgetKey(),
        rotate: () => {
            pair = generateKeyPair();
        },
        moveTo: (next: string) => {
            base = next;
        },
        keyFetches: () => sent.filter((s) => s.url.endsWith('/auth/pq/key')).length,
    };
}

describe('createPqSeal', () => {
    it('sends the body sealed and hands back the opened answer', async () => {
        const server = serve();

        await expect(server.login()).resolves.toEqual({ status: 200, body: { echoed: BODY }, sealed: true });

        const login = server.sent[1];
        expect(login?.method).toBe('POST');
        expect(JSON.stringify(login?.body)).not.toContain('correct-horse');
    });

    it('hands the caller context (a signal, headers) to the transport', async () => {
        const server = serve();
        const context = { signal: new AbortController().signal, headers: { 'X-A': '1' } };

        await server.login(context);

        expect(server.sent[1]?.context).toBe(context);
    });

    it('asks for the key once and reuses it, until it is told to forget it', async () => {
        const server = serve();

        await server.login();
        await server.login();
        expect(server.keyFetches()).toBe(1);

        server.forgetKey();
        await server.login();
        expect(server.keyFetches()).toBe(2);
    });

    it('fetches the key again and sends once more after the server changed its key', async () => {
        const server = serve();

        await server.login();
        server.rotate();
        await expect(server.login()).resolves.toMatchObject({ status: 200, body: { echoed: BODY } });

        expect(server.keyFetches()).toBe(2);
    });

    it('asks the new server for its key when the server changes', async () => {
        const server = serve();

        await server.login();
        server.moveTo('https://other.example');
        await server.login();

        expect(server.sent.map((s) => s.url)).toEqual([
            'https://bee.example/auth/pq/key',
            'https://bee.example/auth/admin-login',
            'https://other.example/auth/pq/key',
            'https://other.example/auth/admin-login',
        ]);
    });

    it('takes the status from inside the seal and does not throw on a refusal', async () => {
        const server = serve(() => ({ status: 401, body: { error: 'Wrong password' } }));

        await expect(server.login()).resolves.toEqual({ status: 401, body: { error: 'Wrong password' }, sealed: true });
    });

    it('does not send the request when the key endpoint fails', async () => {
        const send = jest.fn(async () => ({ status: 503, body: { error: 'later' } }));
        const seal = createPqSeal({ send, keyUrl: () => 'https://bee.example/auth/pq/key' });

        await expect(
            seal.sealedRequest({ routeId: ROUTE, method: 'POST', url: 'https://bee.example/auth/admin-login', body: BODY }),
        ).rejects.toMatchObject({ code: 'key_unavailable' });

        expect(send).toHaveBeenCalledTimes(1);
    });

    it('refuses a 2xx answer that came back without a seal', async () => {
        const pair = generateKeyPair();
        const key = { v: 1, alg: 'QSF-ML-KEM-1024-P-384', kid: pair.kid, publicKey: b64uEncode(pair.publicKey), previousKid: null };
        const seal = createPqSeal({
            send: async (_method, url) => ({ status: 200, body: url.endsWith('/key') ? key : { ok: true } }),
            keyUrl: () => 'https://bee.example/auth/pq/key',
        });

        await expect(
            seal.sealedRequest({ routeId: ROUTE, method: 'POST', url: 'https://bee.example/auth/admin-login', body: BODY }),
        ).rejects.toMatchObject({ code: 'unsealed_response' });
    });
});
