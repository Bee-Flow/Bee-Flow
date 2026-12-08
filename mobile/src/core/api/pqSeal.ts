/**
 * The transport seal on the phone: a request to a sealed route goes out sealed
 * to the server's public key and its answer comes back sealed (core/crypto/pqSeal,
 * the code the server opens with).
 *
 * The rules of an exchange (key cache, one retry when the server rotated its
 * key, a 2xx without a seal refused, a server without a key endpoint sent the
 * request as it is) live in core/crypto/pqSeal/vendor/client.mjs, the same file the
 * browser runs. This file adds what only the phone needs:
 *
 *   - the randomness comes from core/crypto/random (Hermes has no
 *     `crypto.getRandomValues`);
 *   - the key belongs to one server: when the configured server changes, the
 *     key in hand is forgotten before the next call.
 *
 * The transport is handed in (client.ts gives its own expo/fetch exchange), so
 * this module does not import the client and the client can import it.
 */

import { createSealedClient } from '../crypto/pqSeal';
import type { Exchange, PqSealRouteId, SealedExchange } from '../crypto/pqSeal';
import { randomBytes } from '../crypto/random';

export type { PqSealRouteId, SealedExchange };

/** The key endpoint, as the mobile client writes an auth path. */
export const PQ_KEY_PATH = '/auth/pq/key';

/** What a sealed call hands to the transport along with the request. */
export interface SealContext {
    signal?: AbortSignal;
    headers?: Record<string, string>;
}

export interface SealTransport {
    /** One HTTP exchange with a JSON body: the status and the parsed body, whatever the status. */
    send(method: string, url: string, body: unknown, context?: SealContext): Promise<Exchange>;
    /** The key endpoint's URL on the server in use. Throws when no server is configured. */
    keyUrl(): string;
}

/** One call on a sealed route: `body` is the JSON body before sealing. */
export interface SealedCall {
    routeId: PqSealRouteId;
    method: string;
    url: string;
    body: unknown;
    context?: SealContext;
}

export interface PqSeal {
    /** One exchange on a sealed route: the status and the parsed body, opened. Does not throw on a non-2xx. */
    sealedRequest(call: SealedCall): Promise<SealedExchange>;
    /** Forget the key in hand (sign-out, another server). */
    forgetKey(): void;
}

export function createPqSeal(transport: SealTransport): PqSeal {
    let keyUrl = '';
    const client = createSealedClient<SealContext>({
        send: (method, url, body, context) => transport.send(method, url, body, context),
        fetchKey: () => transport.send('GET', keyUrl, undefined),
        randomBytes,
    });
    return {
        sealedRequest({ routeId, method, url, body, context }) {
            const next = transport.keyUrl();
            if (next !== keyUrl) {
                client.forgetKey();
                keyUrl = next;
            }
            return client.sealedRequest(routeId, method, url, body, context);
        },
        forgetKey: () => client.forgetKey(),
    };
}
