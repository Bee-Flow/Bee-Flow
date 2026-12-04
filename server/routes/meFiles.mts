/**
 * GET /api/me/files — the files of the caller's own chats, for the Documents overview (usecases/files/listMyFiles.mts).
 *
 *   ?before=<ISO date-time with offset>   the next older window (the `before` of the previous answer)
 *   200 { conversations: [{ id, kind, agentId?, title, updatedAt, projectId, messages: [<file fields only>] }],
 *         window, more, before }
 *   401 without a session · 423 `document_encryption_key_unavailable` under zero-knowledge encryption without the
 *   session key · 429 too many requests (DOCUMENTS_CHAT_FILES_RPM per person per minute)
 *
 * The person is the session's; nothing in the request names whose chats are read. Not cached.
 */
import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import type { MyFiles, MyFilesRequest } from '../usecases/files/listMyFiles.mts';
import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (s: { query?: unknown }) => RequestHandler };
const { z } = nodeRequire('../utils/zod.js') as { z: typeof import('zod').z };
const { queryOf } = nodeRequire('../core/http/schemaParts.js') as { queryOf: (shape: Record<string, unknown>, what: string) => import('zod').ZodType };

export interface MeFilesDeps {
    requireAuth: RequestHandler;
    /** Requests per person per minute. */
    rateLimit: RequestHandler;
    list: (req: MyFilesRequest) => Promise<MyFiles>;
    /** What a chat nobody named is called, in the person's language (core/conversation/shownChatTitle.mts). */
    untitled: (req: Request, userId: string) => Promise<string>;
}

export const RPM_ENV = 'DOCUMENTS_CHAT_FILES_RPM';
export const DEFAULT_RPM = 60;

const BEFORE_TEXT = 'before is the date and time the previous answer gave (ISO 8601, with a time zone).';
const FilesQuery = queryOf({ before: z.iso.datetime({ offset: true, error: BEFORE_TEXT }).optional() }, 'The list of your chat files');

type Session = { user: { id: string }; encryptionKey?: string | null };

const passThrough: RequestHandler = (_req, _res, next) => next();

function defaults(): MeFilesDeps {
    const { requireAuth } = nodeRequire('../auth/permissions.js') as { requireAuth: RequestHandler };
    const { perUserRateLimit } = nodeRequire('../utils/perUserRateLimit.js') as { perUserRateLimit: (o: { windowMs: number; max: number; name: string }) => RequestHandler };
    const perMinute = envInt(RPM_ENV, DEFAULT_RPM, { min: 0 });
    return {
        requireAuth,
        rateLimit: perMinute > 0 ? perUserRateLimit({ windowMs: 60_000, max: perMinute, name: 'me-files' }) : passThrough,
        list: (req) => (nodeRequire('../usecases/files/listMyFiles.mts') as typeof import('../usecases/files/listMyFiles.mts')).listMyFiles(req),
        untitled: async (req, userId) => {
            const { personLocale } = nodeRequire('../i18n/personLocale.mts') as typeof import('../i18n/personLocale.mts');
            const { shownChatTitle } = nodeRequire('../core/conversation/shownChatTitle.mts') as typeof import('../core/conversation/shownChatTitle.mts');
            return shownChatTitle(null, await personLocale(req, userId));
        },
    };
}

/** A chat nobody named reads as "new chat" in the person's language, never the store's English placeholder. */
async function withShownTitles(files: MyFiles, untitled: () => Promise<string>): Promise<MyFiles> {
    const { isPlaceholderTitle } = nodeRequire('../core/conversation/firstMessageTitle.mts') as typeof import('../core/conversation/firstMessageTitle.mts');
    if (!files.conversations.some((c) => isPlaceholderTitle(c.title))) return files;
    const name = await untitled();
    return { ...files, conversations: files.conversations.map((c) => (isPlaceholderTitle(c.title) ? { ...c, title: name } : c)) };
}

export function makeMeFilesRouter(over: Partial<MeFilesDeps> = {}): Router {
    const deps: MeFilesDeps = { ...defaults(), ...over };
    const router = express.Router();
    router.get('/', deps.requireAuth, deps.rateLimit, validate({ query: FilesQuery }), async (req: Request, res: Response) => {
        const session = req.session as unknown as Session;
        const { before } = req.query as { before?: string };
        const userId = String(session.user.id);
        const files = await deps.list({ userId, encryptionKey: session.encryptionKey || null, before: before ?? null });
        res.set('Cache-Control', 'private, no-store');
        res.json(await withShownTitles(files, () => deps.untitled(req, userId)));
    });
    return router;
}
