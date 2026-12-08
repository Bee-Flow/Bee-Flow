import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { generateKeyPair, isSealedRequest, openRequest, sealResponse } from '@shared/pqSeal/index.mjs';
import { b64uEncode } from '@shared/pqSeal/codec.mjs';
import { RefusedError } from './mutate';
import { createPqSeal } from './pqSeal';
import { __setSealingForTests } from './pqSealMode';
import { apiFetch, apiJson, apiRequest, sealedRequest } from './typedRequest';
import { API_BASE } from '../utils/helpers';
import { CLIENT_VERSION } from '../utils/appVersion';

// A server in miniature: it holds a key pair, shows the public half on the key endpoint and
// answers a sealed request with a sealed answer. Everything in between (authFetch, the shared
// client, the seal itself) runs for real.
const ROUTE = 'auth.admin-login';
const URL_LOGIN = API_BASE + '/auth/admin-login';
const KEY_URL = API_BASE + '/auth/pq/key';

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function fakeServer(answer: (body: unknown) => { status: number; body: unknown }) {
    let pair = generateKeyPair();
    const seen: Array<{ url: string; init?: RequestInit; opened?: unknown }> = [];
    const keyAnswer = () => json(200, { v: 1, alg: 'QSF-ML-KEM-1024-P-384', kid: pair.kid, publicKey: b64uEncode(pair.publicKey), previousKid: null });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        if (url === KEY_URL) {
            seen.push({ url });
            return keyAnswer();
        }
        const wire: unknown = JSON.parse(String(init?.body));
        if (!isSealedRequest(wire)) {
            seen.push({ url, init });
            return json(400, { error: 'not sealed', code: 'pq_seal_invalid' });
        }
        if (wire.kid !== pair.kid) {
            seen.push({ url, init });
            return json(409, { error: 'unknown key', code: 'pq_kid_unknown' });
        }
        const opened = openRequest({ routeId: ROUTE, secretKey: pair.secretKey, wire });
        seen.push({ url, init, opened: opened.body });
        const { status, body } = answer(opened.body);
        return json(200, sealResponse({ routeId: ROUTE, kid: opened.kid, resKey: opened.resKey, status, body }));
    });
    return { fetchMock, seen, rotate: () => { pair = generateKeyPair(); } };
}

// The test setup sends sealed calls as they are; here the seal itself is the subject.
beforeAll(() => __setSealingForTests(true));
afterAll(() => __setSealingForTests(false));

describe('the sealed option of the typed requests', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    describe('against a server with the seal', () => {
        let server: ReturnType<typeof fakeServer>;
        beforeEach(() => {
            server = fakeServer((body) => ({ status: 200, body: { echoed: body } }));
            vi.stubGlobal('fetch', server.fetchMock);
        });

        it('sends the body sealed and hands back the opened answer', async () => {
            const out: { echoed: unknown } = await apiJson('POST /auth/admin-login', {
                body: { username: 'ada', password: 'correct-horse-battery-staple' },
                sealed: ROUTE,
            });
            expect(out.echoed).toEqual({ username: 'ada', password: 'correct-horse-battery-staple' });
            const login = server.seen.find((s) => s.url === URL_LOGIN);
            expect(login?.init?.method).toBe('POST');
            expect(String(login?.init?.body)).not.toContain('correct-horse');
            expect(login?.init?.headers).toMatchObject({ 'Content-Type': 'application/json' });
        });

        it('says which build sent the call', async () => {
            await apiRequest('POST /auth/admin-login', { body: { username: 'ada', password: 'pw-for-the-version-test' }, sealed: ROUTE });
            const login = server.seen.find((s) => s.url === URL_LOGIN);
            expect(CLIENT_VERSION).toMatch(/^[A-Za-z0-9.+_-]{1,24}$/);
            expect(login?.init?.headers).toMatchObject({ 'X-Beeflow-Client-Version': CLIENT_VERSION });
        });

        it('passes the caller headers and signal through, and leaves the method to the route', async () => {
            const signal = new AbortController().signal;
            await apiRequest('POST /auth/admin-login', {
                body: { username: 'ada', password: 'pw-for-the-headers-test' },
                init: { signal, headers: { 'X-A': '1' } },
                sealed: ROUTE,
            });
            const login = server.seen.find((s) => s.url === URL_LOGIN);
            expect(login?.init).toMatchObject({ signal, method: 'POST' });
            expect(login?.init?.headers).toMatchObject({ 'X-A': '1' });
        });

        it('fetches the key again and sends once more after the server changed its key', async () => {
            const call = () => apiJson('POST /auth/admin-login', { body: { username: 'ada', password: 'pw-before-and-after' }, sealed: ROUTE });
            await call();
            server.rotate();
            await expect(call()).resolves.toEqual({ echoed: { username: 'ada', password: 'pw-before-and-after' } });
            expect(server.seen.filter((s) => s.url === KEY_URL).length).toBe(2);
        });
    });

    it('takes the status from inside the seal: apiRequest throws, apiFetch hands the Response back', async () => {
        const server = fakeServer(() => ({ status: 401, body: { error: 'Wrong password' } }));
        vi.stubGlobal('fetch', server.fetchMock);
        const options = { body: { username: 'ada', password: 'not-the-password' }, sealed: ROUTE } as const;
        await expect(apiRequest('POST /auth/admin-login', options)).rejects.toBeInstanceOf(RefusedError);
        await expect(apiJson('POST /auth/admin-login', options)).rejects.toThrow('Wrong password');
        const res = await apiFetch('POST /auth/admin-login', options);
        expect(res.status).toBe(401);
        expect(await res.json()).toEqual({ error: 'Wrong password' });
    });

    it('sealedRequest gives the status and the body of a call outside the typed operations', async () => {
        const server = fakeServer((body) => ({ status: 201, body: { got: body } }));
        vi.stubGlobal('fetch', server.fetchMock);
        await expect(sealedRequest(ROUTE, 'POST', URL_LOGIN, { a: 1 })).resolves.toEqual({ status: 201, body: { got: { a: 1 } }, sealed: true });
    });
});

describe('createPqSeal', () => {
    const transportOf = (answers: Record<string, () => Response>) => {
        const calls: Array<{ url: string; body?: unknown }> = [];
        const transport = vi.fn(async (url: string, init?: { body?: unknown }) => {
            calls.push({ url, body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
            return answers[url]();
        });
        return { transport, calls };
    };

    it('sends the request as it is to a server without a key endpoint', async () => {
        const { transport, calls } = transportOf({ '/k': () => json(404, { error: 'Not found' }), '/login': () => json(200, { ok: true }) });
        const seal = createPqSeal(transport, '/k');
        await expect(seal.sealedRequest(ROUTE, 'POST', '/login', { a: 1 })).resolves.toEqual({ status: 200, body: { ok: true }, sealed: false });
        expect(calls[1]).toEqual({ url: '/login', body: { a: 1 } });
    });

    it('does not send the request when the key endpoint fails', async () => {
        const { transport, calls } = transportOf({ '/k': () => json(503, { error: 'later' }), '/login': () => json(200, { ok: true }) });
        const seal = createPqSeal(transport, '/k');
        await expect(seal.sealedRequest(ROUTE, 'POST', '/login', { a: 1 })).rejects.toMatchObject({ code: 'key_unavailable' });
        expect(calls.map((c) => c.url)).toEqual(['/k']);
    });

    it('gives a bodiless Response for an answer without a body', async () => {
        const { transport } = transportOf({ '/k': () => json(404, {}), '/login': () => new Response(null, { status: 204 }) });
        const res = await createPqSeal(transport, '/k').sealedFetch(ROUTE, 'POST', '/login', { a: 1 });
        expect(res.status).toBe(204);
        expect(await res.text()).toBe('');
    });
});

describe('with sealing off, as the test setup leaves it', () => {
    beforeEach(() => __setSealingForTests(false));
    afterEach(() => { __setSealingForTests(true); vi.unstubAllGlobals(); });

    it('sends the call as it is, without asking for the key', async () => {
        const server = fakeServer(() => ({ status: 200, body: {} }));
        vi.stubGlobal('fetch', server.fetchMock);
        const res = await apiFetch('POST /auth/admin-login', { body: { username: 'ada', password: 'pw-sent-as-it-is' }, sealed: ROUTE });
        expect(res.status).toBe(400);
        expect(server.seen.map((s) => s.url)).toEqual([URL_LOGIN]);
        expect(JSON.parse(String(server.seen[0]?.init?.body))).toEqual({ username: 'ada', password: 'pw-sent-as-it-is' });
    });
});
