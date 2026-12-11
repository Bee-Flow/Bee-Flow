/**
 * A Word, Excel or PowerPoint file still in the chat's composer, kept for a short while so the file panel can show it
 * before the message is sent (core/documents/preview/chatDraftFiles.mts). Mounted by routes/filePreviews.mts at
 * /api/file-previews/drafts; the picture itself comes from GET /api/file-previews with the key this answers.
 *
 *   POST   /            one file (multipart field `file`; .docx, .xlsx or .pptx, at most CHAT_DRAFT_FILE_MAX_BYTES)
 *                       201 { file: <storage key> }  under the caller's own users/<id>/drafts/
 *                       413 too large · 415 not one of those kinds (the upload guard sniffs the bytes) · 429 too many
 *   DELETE /?file=<key> 204  the draft is gone (sent, or taken out of the composer); 404 for anything that is not
 *                       one of the caller's own drafts, whoever's it is
 *
 * The composer of an incognito chat takes no files, so it makes no drafts. A draft is never the file the chat works on:
 * the sent message uploads its file with the turn, as before, and the composer deletes the draft.
 */
import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import { envCap } from '../utils/envNumber.mts';
import {
    DRAFT_MIMES, configDraftIndex, draftExtension, draftKey, draftsPerUser, isDraftOf, type DraftIndex,
} from '../core/documents/preview/chatDraftFiles.mts';
import { ownStorageKey } from './studioDocuments/chatFile.mts';
import { hashOfObject, removePreviewsOf } from '../core/documents/preview/previewCleanup.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { queryOf, bodyOf, worded } = nodeRequire('../core/http/schemaParts.js') as {
    queryOf: (shape: Record<string, unknown>, what: string) => import('zod').ZodType;
    bodyOf: (shape: Record<string, unknown>, what: string) => import('zod').ZodType;
    worded: (message: string) => import('zod').ZodString;
};
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (s: { query?: unknown; body?: unknown }) => RequestHandler };
const { HttpError } = nodeRequire('../core/http/errors.js') as typeof import('../shared/httpErrors.js');

type Session = { user: { id: string } };
type UploadedFile = { buffer: Buffer; originalname: string; mimetype: string };

/** The largest draft: the composer's own limit for a file in a message (14.5 MB). */
export const DEFAULT_DRAFT_MAX_BYTES = Math.floor(14.5 * 1024 * 1024);

export interface DraftStorageWrite {
    isAvailable: () => boolean;
    uploadSealedFile: (key: string, buffer: Buffer, contentType: string, scope: { type: 'ud'; id: string }) => Promise<unknown>;
    deleteFile: (key: string) => Promise<unknown>;
}

export interface FilePreviewDraftDeps {
    requireAuth: RequestHandler;
    storage: DraftStorageWrite;
    index: DraftIndex;
    /** Drafts per person per minute. */
    rateLimit: RequestHandler;
    /** The upload guard: one file, its size, its kind (declared and sniffed). */
    upload: RequestHandler;
    maxPerUser: () => number;
    /** The previews made of a draft go with it (core/documents/preview/previewCleanup.mts): the hash, read before it goes. */
    previewHash: (key: string) => Promise<string | null>;
    removePreviews: (userId: string, hash: string | null) => Promise<unknown>;
}

const KEY_TEXT = 'file is the storage key of one of your drafts.';
const DraftQuery = queryOf({ file: worded(KEY_TEXT).min(1, KEY_TEXT).max(1024, KEY_TEXT) }, 'Removing a draft');
/** Nothing besides the file itself. */
const DraftBody = bodyOf({}, 'A draft');

const userIdOf = (req: Request): string => String((req.session as unknown as Session).user.id);

function defaults(): Omit<FilePreviewDraftDeps, 'requireAuth'> {
    const { uploadGuard } = nodeRequire('../middleware/uploadGuard.js') as { uploadGuard: (o: { maxBytes: number; allow: readonly string[] }) => RequestHandler };
    const { perUserRateLimit } = nodeRequire('../utils/perUserRateLimit.js') as { perUserRateLimit: (o: Record<string, unknown>) => RequestHandler };
    const perMinute = envCap('CHAT_DRAFT_FILE_RPM', 30);
    return {
        storage: nodeRequire('../stores/storageStore.js') as DraftStorageWrite,
        index: configDraftIndex(),
        rateLimit: perMinute > 0 ? perUserRateLimit({ windowMs: 60_000, max: perMinute, name: 'chat-draft-files' }) : (_req, _res, next) => next(),
        upload: uploadGuard({ maxBytes: envCap('CHAT_DRAFT_FILE_MAX_BYTES', DEFAULT_DRAFT_MAX_BYTES) || DEFAULT_DRAFT_MAX_BYTES, allow: Object.values(DRAFT_MIMES) }),
        maxPerUser: () => draftsPerUser(),
        previewHash: (key) => hashOfObject(key),
        removePreviews: (userId, hash) => removePreviewsOf(userId, [hash]),
    };
}

export function makeFilePreviewDraftsRouter(over: Partial<FilePreviewDraftDeps> & Pick<FilePreviewDraftDeps, 'requireAuth'>): Router {
    const deps: FilePreviewDraftDeps = { ...defaults(), ...over };
    const router = express.Router();
    /** A draft and the previews made of it: nothing of a file that was never sent stays behind (an incognito chat's too). */
    async function removeDraft(userId: string, key: string): Promise<void> {
        const hash = await deps.previewHash(key).catch(() => null);
        await deps.storage.deleteFile(key).catch(() => undefined);
        await deps.removePreviews(userId, hash).catch(() => undefined);
    }

    router.post('/', deps.requireAuth, deps.rateLimit, deps.upload, validate({ body: DraftBody }), async (req: Request, res: Response) => {
        const userId = userIdOf(req);
        const file = (req as Request & { file?: UploadedFile }).file;
        const extension = file ? draftExtension(file.originalname, file.mimetype) : null;
        if (!file || !extension) throw new HttpError(415, 'draft_unsupported', 'Only a Word, Excel or PowerPoint file is shown before it is sent.');
        if (!deps.storage.isAvailable()) throw new HttpError(503, 'storage_unavailable', 'Files cannot be kept right now.');
        const key = draftKey(userId, extension);
        await deps.storage.uploadSealedFile(key, file.buffer, DRAFT_MIMES[extension] as string, { type: 'ud', id: userId });
        const over = await deps.index.add(userId, key, deps.maxPerUser());
        for (const old of over) await removeDraft(userId, old);
        res.status(201).json({ file: key });
    });

    router.delete('/', deps.requireAuth, validate({ query: DraftQuery }), async (req: Request, res: Response) => {
        const userId = userIdOf(req);
        const key = ownStorageKey((req.query as { file: string }).file, userId);
        if (!key || !isDraftOf(key, userId)) throw new HttpError(404, 'file_not_found', 'File not found');
        await removeDraft(userId, key);
        await deps.index.remove(userId, key);
        res.status(204).end();
    });

    return router;
}
