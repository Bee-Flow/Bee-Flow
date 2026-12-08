/**
 * The transport seal on a route: `pqSeal('<route id>')` in front of `validate()`.
 *
 *   router.post('/admin-login', loginLimiter, pqSeal('auth.admin-login'), validate({ body: Login }), handler)
 *
 * A sealed body (`{ pq: 'v1', kid, enc, iv, ct }`, shared/pqSeal/seal.mjs) is opened here and
 * `req.body` becomes the body inside, so the schema and the handler read what they always read.
 * Every JSON answer of that request, an error from the terminal handler included, then goes out
 * sealed under the key only the sender can derive (`{ pq: 'v1', iv, ct }`, with the HTTP status
 * inside as well). An answer that is not JSON (a redirect, an empty 204) is not sealed.
 *
 * Refusals, all unsealed because no answer key exists yet, except the last:
 *   409 pq_kid_unknown   sealed to a key this server does not hold (rotated away): fetch the key again
 *   400 pq_seal_invalid  not a seal this server can open
 *   400 pq_seal_stale    opened, but sealed longer ago (or further ahead) than PQ_SEAL_MAX_SKEW_MS
 *                        (default 300000, 0: not checked); this one is answered sealed
 *
 * A body without a seal is accepted while the crypto transition window is open
 * (security/cryptoTransition.mts) and counted as `unsealed_request` under
 * `<route id>|<client>|<client version>`; after the window it is refused with 426
 * `client_update_required`.
 *
 * The route id comes from shared/pqSeal/routes.mjs, the list the clients seal by; `pqSeal()`
 * throws at mount time on an id that is not in it.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { PqSealError, hasSealMarker, isKid, isPqSealRouteId, isSealedRequest, openRequest, sealResponse } from '../../shared/pqSeal/index.mjs';
import type { PqSealRouteId } from '../../shared/pqSeal/routes.mjs';
import { envInt } from '../../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../shared/httpErrors.js') as {
    HttpError: new (status: number, code: string, message: string) => Error;
};
const { normalizeClient } = nodeRequire('../../telemetry/requestClient.js') as { normalizeClient: (value: unknown) => string };

export interface PqSealDeps {
    /** The secret key a key id names, or null (auth/pqSeal/keyring.mts). */
    secretKeyFor: (kid: string) => Promise<Uint8Array | null>;
    isFallbackOpen: (now?: number) => boolean;
    noteLegacyUse: (kind: 'unsealed_request', detail: string) => void;
    now: () => number;
}

/** What a sealed request carries after the seal opened. */
/**
 * The seal as a route sees it. It reads no path parameter, and says so with the widest plain
 * type: a bare `RequestHandler` would make the router type every `req.params` value of the
 * route it sits on as `string | string[]`, where the path alone gives `string`.
 */
export type PqSealHandler = RequestHandler<Record<string, string>>;

export interface PqSealedRequest extends Request {
    pqSealed?: true;
}

const VERSION_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-+_';
const MAX_VERSION_LENGTH = 24;

/** Milliseconds a sealed request's own time may differ from the server's; 0: not checked. */
export const maxSkewMs = (): number => envInt('PQ_SEAL_MAX_SKEW_MS', 300_000, { min: 0 });

/** The client's version as it says it (X-Beeflow-Client-Version), cut to a short plain token. */
export function clientVersionOf(value: unknown): string {
    if (typeof value !== 'string') return '-';
    const text = value.trim();
    if (!text || text.length > MAX_VERSION_LENGTH) return '-';
    for (const ch of text) if (!VERSION_CHARS.includes(ch)) return '-';
    return text;
}

const realDeps = (): PqSealDeps => {
    const keyring = nodeRequire('./keyring.mts') as { secretKeyFor: PqSealDeps['secretKeyFor'] };
    const transition = nodeRequire('../../security/cryptoTransition.mts') as Pick<PqSealDeps, 'isFallbackOpen' | 'noteLegacyUse'>;
    return {
        secretKeyFor: (kid) => keyring.secretKeyFor(kid),
        isFallbackOpen: (now) => transition.isFallbackOpen(now),
        noteLegacyUse: (kind, detail) => transition.noteLegacyUse(kind, detail),
        now: Date.now,
    };
};

const invalid = (): Error => new HttpError(400, 'pq_seal_invalid', 'This request could not be opened. Reload and try again.');

/** From here on every JSON answer of this request is sealed, with its status inside. */
function sealAnswers(res: Response, routeId: string, kid: string, resKey: Uint8Array): void {
    res.locals.pqResKey = resKey;
    const plainJson = res.json.bind(res);
    res.json = function sealedJson(body?: unknown) {
        // Never from a cache: an answer opens for one request only.
        res.set('Cache-Control', 'no-store');
        return plainJson(sealResponse({ routeId, kid, resKey, status: res.statusCode, body }));
    };
}

async function openSealed(deps: PqSealDeps, routeId: string, req: PqSealedRequest, res: Response): Promise<void> {
    const wire: unknown = req.body;
    if (!isSealedRequest(wire) || !isKid(wire.kid)) throw invalid();
    const secretKey = await deps.secretKeyFor(wire.kid);
    if (!secretKey) throw new HttpError(409, 'pq_kid_unknown', 'This request was sealed to a key that is no longer in use.');
    let opened;
    try {
        opened = openRequest({ routeId, secretKey, wire });
    } catch (err) {
        if (err instanceof PqSealError) throw invalid();
        throw err;
    } finally {
        secretKey.fill(0);
    }
    sealAnswers(res, routeId, opened.kid, opened.resKey);
    const skew = maxSkewMs();
    if (skew > 0 && Math.abs(deps.now() - opened.ts) > skew) {
        throw new HttpError(400, 'pq_seal_stale', 'This request was made too long ago, or the clock of this device is off. Check the time and try again.');
    }
    req.body = opened.body;
    req.pqSealed = true;
}

/**
 * The seal middleware for any route id, over the given collaborators (tests hand in their own;
 * routes use `pqSeal`). A function is asked on every request, so what it answers may change.
 */
export function createPqSeal(overrides: Partial<PqSealDeps> | (() => Partial<PqSealDeps> | null) = {}): (routeId: string) => PqSealHandler {
    let real: PqSealDeps | null = null;
    let fixed: PqSealDeps | null = null;
    const d = (): PqSealDeps => {
        if (typeof overrides === 'function') return { ...(real ??= realDeps()), ...overrides() };
        return (fixed ??= { ...realDeps(), ...overrides });
    };
    return (routeId) => {
        function pqSealMiddleware(req: Request, res: Response, next: NextFunction): void {
            const deps = d();
            if (hasSealMarker(req.body)) {
                openSealed(deps, routeId, req, res).then(() => next(), next);
                return;
            }
            if (!deps.isFallbackOpen(deps.now())) {
                next(new HttpError(426, 'client_update_required', 'This version of the app is no longer supported. Update Bee Flow to continue.'));
                return;
            }
            deps.noteLegacyUse('unsealed_request', `${routeId}|${normalizeClient(req.headers['x-beeflow-client'])}|${clientVersionOf(req.headers['x-beeflow-client-version'])}`);
            next();
        }
        return Object.assign(pqSealMiddleware, { pqSealRouteId: routeId });
    };
}

/** What a test put under the routes' own seal, or null: the real keyring, window and clock. */
let routeOverrides: Partial<PqSealDeps> | null = null;

const sealFor = createPqSeal(() => routeOverrides);

/**
 * The seal on one route of shared/pqSeal/routes.mjs. Mount it after the rate limiter and before
 * `validate()`, the handler, and any middleware that reads the body (a limiter keyed on a body
 * field, a gate that checks one): before the seal opens, the body is the seal.
 */
export function pqSeal(routeId: PqSealRouteId): PqSealHandler {
    if (!isPqSealRouteId(routeId)) throw new Error(`pqSeal: "${String(routeId)}" is not a route id of shared/pqSeal/routes.mjs`);
    return sealFor(routeId);
}

/** The route id a handler seals under, or null when it is not a seal. */
export function sealRouteIdOf(handler: unknown): string | null {
    const id = (handler as { pqSealRouteId?: unknown } | null)?.pqSealRouteId;
    return typeof id === 'string' ? id : null;
}

/** Tests: other collaborators under every mounted `pqSeal()` (a key pair, a window, a clock); null puts the real ones back. */
export function __setDepsForTests(deps: Partial<PqSealDeps> | null): void {
    routeOverrides = deps;
}

/** Did this request arrive sealed (and has it been opened)? */
export function isPqSealed(req: Request): boolean {
    return (req as PqSealedRequest).pqSealed === true;
}
