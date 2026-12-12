/**
 * App Studio: the address of a push source's inbox, mounted at /api/studio-warehouse (index.js), beside the organisation's declaration (studioWarehouseOrg.mts).
 *
 *   POST /inbox/:inboxId   events of one source, as JSON, with `Authorization: Bearer <secret>`;
 *                    202 { accepted: <number of events> }
 *
 * No session: the secret of the address is the credential (appStudio/warehouse/inbox.mts has the
 * order of the checks and what a delivery can do). The id in the address is an address, not a
 * secret, and nothing in the request names an app, a source or a table: the address row does. What
 * a caller without the secret can learn is nothing: an unknown address, a wrong secret, a source
 * the owner has not confirmed or has paused, and a warehouse that is off are the same 404. Before
 * the address is looked at, the same for every address: the per-caller rate limit (named,
 * STUDIO_WH_INBOX_IP_RPM per caller, default 1200) and the content type (415). The body is read
 * and parsed only AFTER the address and the secret of the header fit (inbox.mts admitPush), so a
 * caller without the secret never makes the server read or parse a body; then its size (413,
 * STUDIO_WH_INBOX_BODY_MAX_BYTES) and its events.
 *
 * This router reads its own body (boot/httpMiddleware.js parsesOwnBody), with its own limit. In
 * front of it (index.js) only the server's global layers and the module gate of App Studio run: a
 * cached switch that answers 404 when App Studio is off and lets the request through otherwise;
 * none of them reads the body or looks up an address.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, Response } from 'express';
import { admitPush, deliverPush, inboxLimits, type Admitted, type InboxDeps, type Refused } from '../appStudio/warehouse/inbox.mts';

const nodeRequire = createRequire(import.meta.url);

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { perUserRateLimit } = nodeRequire('../utils/perUserRateLimit.js') as { perUserRateLimit: (o: Record<string, unknown>) => Handler };
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { z } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');
const { envInt } = nodeRequire('../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

const BEARER = 'Bearer ';
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789_';

/** The secret of a request: what follows "Bearer " in the Authorization header, or an empty text. */
function secretOf(req: Request): string {
    const header = req.get('authorization') || '';
    return header.startsWith(BEARER) ? header.slice(BEARER.length).trim().slice(0, 200) : '';
}

/** An address id has the shape the server makes (inb_ and hex); anything else is the same 404. */
function wellFormed(id: unknown): id is string {
    if (typeof id !== 'string' || id.length < 8 || id.length > 64) return false;
    for (const ch of id) if (!ID_CHARS.includes(ch)) return false;
    return true;
}

export function makeStudioWarehouseInboxRouter(deps?: InboxDeps) {
    const limits = inboxLimits();
    const ipMax = envInt('STUDIO_WH_INBOX_IP_RPM', 1200, { min: 0 });
    const ipLimiter: Handler = ipMax === 0
        ? (_req, _res, next) => next()
        : perUserRateLimit({ windowMs: 60_000, max: ipMax, name: 'studio-wh-inbox-ip', keyFn: (req: Request) => `whinboxip:${req.ip || 'unknown'}` });

    const jsonOnly: Handler = (req, _res, next) => {
        if (!req.is('application/json')) throw new HttpError(415, 'unsupported_media_type', 'Send the events as application/json.');
        next();
    };
    const body = express.json({ type: 'application/json', limit: limits.bodyMaxBytes || Infinity, strict: false });

    /** The answer of a refusal: one 404 for whatever a caller without the secret could learn. */
    function refuse(res: Response, out: Refused): never {
        if (out.status === 404) throw new HttpError(404, 'not_found', 'Not found');
        if (out.status === 429) res.set('Retry-After', String(out.retryAfterSecs));
        throw new HttpError(out.status, out.code, out.error);
    }

    /** The address and the secret of the header, before a byte of the body is read. */
    async function admit(req: Request, res: Response, next: NextFunction): Promise<void> {
        res.set('Cache-Control', 'no-store');
        const id = req.params.inboxId;
        if (!wellFormed(id)) throw new HttpError(404, 'not_found', 'Not found');
        const out = await admitPush(id, secretOf(req), deps);
        if (!('admitted' in out)) refuse(res, out);
        res.locals.inbox = out.admitted;
        next();
    }

    async function receive(req: Request, res: Response): Promise<void> {
        const out = await deliverPush(res.locals.inbox as Admitted, req.body, deps);
        if (out.status !== 202) refuse(res, out);
        res.status(202).json({ accepted: out.accepted });
    }

    const router = express.Router();
    router.post('/inbox/:inboxId', ipLimiter, jsonOnly, admit, body, validate({ body: z.unknown() }), receive);
    return router;
}

export const studioWarehouseInboxRouter = makeStudioWarehouseInboxRouter();
