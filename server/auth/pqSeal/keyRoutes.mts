/**
 * The public key of the transport seal. Mounted at /auth by auth/router.js.
 *
 *   GET /pq/key   { v: 1, alg, kid, publicKey, previousKid }
 *
 * Open on purpose (auth/openRoutes.js): a client needs the key before it can send its sign-in,
 * and the answer is a public key and its id. Cacheable for five minutes, by the client and by
 * anything in between; the clients keep a key for as long (shared/pqSeal/client.mjs).
 */

import { createRequire } from 'node:module';
import type { Request, Response, Router } from 'express';

import type { PublicKeyInfo } from './keyring.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../../shared/httpErrors.js') as {
    HttpError: new (status: number, code: string, message: string) => Error;
};

export interface PqKeyRouteDeps {
    publicKeyInfo: () => Promise<PublicKeyInfo>;
    log: { error: (...args: unknown[]) => void };
}

const defaults = (): PqKeyRouteDeps => ({
    publicKeyInfo: () => (nodeRequire('./keyring.mts') as { publicKeyInfo: () => Promise<PublicKeyInfo> }).publicKeyInfo(),
    log: nodeRequire('../../telemetry/log.js') as PqKeyRouteDeps['log'],
});

export function createPqKeyRouter(overrides: Partial<PqKeyRouteDeps> = {}): Router {
    const deps = { ...defaults(), ...overrides };
    const router = express.Router();

    router.get('/pq/key', async (_req: Request, res: Response) => {
        let info: PublicKeyInfo;
        try {
            info = await deps.publicKeyInfo();
        } catch (err) {
            deps.log.error('[PqSeal] the transport seal key is unavailable:', (err as Error)?.message || err);
            throw new HttpError(503, 'pq_seal_unavailable', 'The transport seal key is unavailable. Try again in a moment.');
        }
        res.set('Cache-Control', 'public, max-age=300');
        res.json(info);
    });

    return router;
}
