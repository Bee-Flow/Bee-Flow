// The transport seal in the browser: a request to a sealed route goes out sealed to the server's
// public key and its answer comes back sealed (shared/pqSeal, the code the server opens with).
//
// The rules of an exchange (key cache, one retry when the server rotated its key, a 2xx without a
// seal refused) live in shared/pqSeal/client.mjs, the same file the phone runs. This file only
// connects it to the browser: the transport it is given (authFetch, from typedRequest.ts) and
// the Response a caller of the typed requests expects back.
//
// The seal's code (a post-quantum KEM) is loaded on the first sealed call, not with the page.

import type { PqSealRouteId } from '@shared/pqSeal/routes.mjs';
import { CLIENT_VERSION } from '../utils/appVersion';
import { sealingOn } from './pqSealMode';
import type { AuthFetchOptions } from '../utils/helpers';
import { API_BASE } from '../utils/helpers';
import { logger } from '../utils/logger';

export type { PqSealRouteId };

/** authFetch, as typedRequest.ts hands it in. */
export type SealTransport = (url: string, init?: AuthFetchOptions) => Promise<Response>;

/** What a sealed call may add to the request: headers, a signal. The method and the body are the seal's. */
type SealInit = Omit<AuthFetchOptions, 'method' | 'body'>;

/** An answer, opened: `sealed` says whether the request went out sealed (false: a server without the seal). */
export interface SealedAnswer {
    status: number;
    body: unknown;
    sealed: boolean;
}

const KEY_PATH = '/auth/pq/key';
const JSON_TYPE = { 'Content-Type': 'application/json' };
/** Every sealed call says which build sent it: the server counts the builds that still send without a seal. */
const VERSION_HEADER = { 'X-Beeflow-Client-Version': CLIENT_VERSION };
/** Statuses a Response may not carry a body with. */
const BODILESS = new Set([204, 205, 304]);

async function exchange(res: Response): Promise<{ status: number; body: unknown }> {
    let body: unknown = null;
    try {
        body = await res.json();
    } catch (err) { logger.debug('no JSON body', err); }
    return { status: res.status, body };
}

/** The answer as the Response the server would have sent without a seal. */
function asResponse({ status, body }: SealedAnswer): Response {
    if (body === null || body === undefined || BODILESS.has(status)) return new Response(null, { status });
    return new Response(JSON.stringify(body), { status, headers: JSON_TYPE });
}

export interface PqSeal {
    /** One exchange on a sealed route: the status and the parsed body, opened. Does not throw on a non-2xx. */
    sealedRequest(routeId: PqSealRouteId, method: string, url: string, body: unknown, init?: SealInit): Promise<SealedAnswer>;
    /** The same exchange as a Response, for callers that read `res.ok` and `res.json()`. */
    sealedFetch(routeId: PqSealRouteId, method: string, url: string, body: unknown, init?: SealInit): Promise<Response>;
}

/** The seal over one transport. `keyUrl` is where the server's public key is fetched. */
export function createPqSeal(transport: SealTransport, keyUrl = `${API_BASE}${KEY_PATH}`): PqSeal {
    const send = async (method: string, url: string, body: unknown, init?: SealInit) => exchange(await transport(url, {
        ...init,
        method,
        headers: { ...JSON_TYPE, ...VERSION_HEADER, ...(init?.headers as Record<string, string> | undefined) },
        body: JSON.stringify(body),
    }));
    let client: Promise<{ sealedRequest: (routeId: string, method: string, url: string, body: unknown, context?: unknown) => Promise<SealedAnswer> }> | null = null;
    const loaded = () => (client ??= import('@shared/pqSeal/index.mjs').then(({ createSealedClient }) => createSealedClient({
        send,
        fetchKey: async () => exchange(await transport(keyUrl)),
    })));

    const sealedRequest: PqSeal['sealedRequest'] = async (routeId, method, url, body, init) => {
        // Off only under the unit tests of a screen (pqSealMode.ts): the call goes out as it is.
        if (!sealingOn()) return { ...(await send(method, url, body, init)), sealed: false };
        return (await loaded()).sealedRequest(routeId, method, url, body, init);
    };
    return {
        sealedRequest,
        sealedFetch: async (...args) => asResponse(await sealedRequest(...args)),
    };
}
