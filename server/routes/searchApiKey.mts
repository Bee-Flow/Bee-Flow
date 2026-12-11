/**
 * The key gate of the search service (routes/search.js, mounted at /api/search): callers present
 * SEARCH_API_KEY as X-API-Key; /health is always public.
 *
 * The key is the only thing that ties a caller to this instance: every search route acts on
 * whatever tenant and knowledge-base ids the body names (the callers are the server's own KB
 * code, which has already authorised them). It is the search service's own key, not the
 * SERVICES_API_KEY the sidecars share: a sidecar that holds that one should not be able to search
 * every knowledge base. During the crypto transition window (security/cryptoTransition.mts)
 * SERVICES_API_KEY is still accepted, counted and logged once; afterwards only SEARCH_API_KEY is.
 *
 * Outside development an unset key does not mean "open", it means "not configured": the gate
 * answers 503 until the operator sets one, and says so once rather than on every request. The
 * keys are read once, when the gate is made, so the mode cannot flip under a running process;
 * the window is asked per request.
 */

import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';

const nodeRequire = createRequire(import.meta.url);
type HttpErrorCtor = new (status: number, code: string, message: string) => Error;
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: HttpErrorCtor };

interface LogPort { warn: (...args: unknown[]) => void; error: (...args: unknown[]) => void }
interface TransitionPort {
    isFallbackOpen: () => boolean;
    noteLegacyUse: (kind: 'services_key_on_search', detail?: string) => void;
}

/**
 * A key from the environment, or null when unset (in production also when it is the example
 * files' `CHANGE_ME` or shorter than 16 characters).
 */
function configuredKey(raw: string | undefined, production: boolean): Buffer | null {
    const value = raw || '';
    if (!value) return null;
    if (production && (value === 'CHANGE_ME' || value.length < 16)) return null;
    return Buffer.from(value, 'utf8');
}

/** timingSafeEqual throws on a length mismatch; a different length is just a wrong key. */
function sameKey(given: Buffer, expected: Buffer | null): boolean {
    return !!expected && given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export function makeSearchApiKeyGate({ env = process.env, log, transition }: {
    env?: Record<string, string | undefined>;
    log: LogPort;
    transition: TransitionPort;
}) {
    const production = env.NODE_ENV === 'production';
    const search = configuredKey(env.SEARCH_API_KEY, production);
    const services = configuredKey(env.SERVICES_API_KEY, production);
    const open = !search && !services && !production;
    if (!search && !services) {
        if (production) log.error('[Search] SEARCH_API_KEY is not set (or a placeholder, or shorter than 16 characters), and neither is SERVICES_API_KEY; /api/search answers 503 until SEARCH_API_KEY is set (openssl rand -hex 24).');
        else log.warn('[Search] SEARCH_API_KEY and SERVICES_API_KEY are not set; /api/search runs without a key (development only).');
    }
    const said = { legacyKey: false, closed: false };

    return function searchApiKeyGate(req: Request, res: Response, next: NextFunction): void {
        if (req.path === '/health' || open) return next();
        const legacyAccepted = !!services && transition.isFallbackOpen();
        if (!search && !legacyAccepted) {
            // Without any key the line above already said so.
            if (services && !said.closed) {
                said.closed = true;
                log.error('[Search] SEARCH_API_KEY is not set and the crypto transition window has closed, so SERVICES_API_KEY is no longer accepted; /api/search answers 503 until SEARCH_API_KEY is set (openssl rand -hex 24).');
            }
            throw new HttpError(503, 'search_service_not_configured', 'search service not configured');
        }
        const given = Buffer.from(String(req.get('X-API-Key') || ''), 'utf8');
        if (sameKey(given, search)) return next();
        if (legacyAccepted && sameKey(given, services)) {
            transition.noteLegacyUse('services_key_on_search', 'api/search');
            if (!said.legacyKey) {
                said.legacyKey = true;
                log.warn('[Search] A caller used SERVICES_API_KEY on /api/search. It is accepted until the crypto transition window closes; set SEARCH_API_KEY on this server and on its callers.');
            }
            return next();
        }
        res.status(401).json({ error: 'invalid or missing X-API-Key' });
    };
}
