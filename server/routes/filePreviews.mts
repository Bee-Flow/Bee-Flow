/**
 * The file panel beside the chat: the picture of a person's file and what can be selected on it.
 * Mounted at /api/file-previews by index.js.
 *
 *   GET  /?file=<storage key>&part=pdf
 *        200 application/pdf  the file itself (a PDF) or what the renderer made of it (an Office file)
 *        202 { status: 'queued'|'rendering', position, retryAfterMs }  ask again after retryAfterMs
 *        503 { code: 'renderer_unavailable' }  nothing here turns this file into a picture
 *        415 { code: 'preview_unsupported' }   not a PDF, Word, Excel or PowerPoint file
 *   GET  /?file=<storage key>&part=map
 *        200 the hit map (core/documents/ooxml/pptx/hitMap.mts) plus `selectable: true` for a
 *            presentation; { selectable: false, pages: [] } for every other file
 *   POST /restore { file, conversationId }
 *        200 { card, message }  that version stored again as the newest, and the chat row that carries it
 *            (usecases/files/restoreFileVersion.mts)
 *
 * Who sees what: only a key under the caller's own users/<id>/ prefix, the rule of the storage proxy
 * and of a chat file card's Download (routes/studioDocuments/chatFile.mts ownStorageKey). Any other
 * key, a missing file and a file of another person all answer 404 alike. The renderer is the seam
 * of core/documents/preview/previewSource.mts.
 */
import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import { OfficeFileUnavailable, readOwnFile, type OfficeStorage } from '../core/documents/officeFileVersions.mts';
import { officeEditLimits } from '../core/documents/ooxml/limits.mts';
import {
    defaultOfficeRenderer, hitMapOf, pdfPreviewOf, previewFormatOf, retryAfterMs, type OfficeRenderer, type RunHitMapJob,
} from '../core/documents/preview/previewSource.mts';
import { restoreFileVersion, type RestoreDeps } from '../usecases/files/restoreFileVersion.mts';
import { ownStorageKey } from './studioDocuments/chatFile.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { queryOf, bodyOf, worded, choice } = nodeRequire('../core/http/schemaParts.js') as {
    queryOf: (shape: Record<string, unknown>, what: string) => import('zod').ZodType;
    bodyOf: (shape: Record<string, unknown>, what: string) => import('zod').ZodType;
    worded: (message: string) => import('zod').ZodString;
    choice: (values: string[], message: string) => import('zod').ZodType;
};
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (s: { query?: unknown; body?: unknown }) => RequestHandler };
const { lazyGate } = nodeRequire('../auth/gateMeta.js') as { lazyGate: (load: () => RequestHandler, meta: Record<string, unknown>) => RequestHandler };
const { HttpError } = nodeRequire('../core/http/errors.js') as typeof import('../shared/httpErrors.js');

type Session = { user: { id: string } };

export interface FilePreviewDeps {
    requireAuth: RequestHandler;
    storage: OfficeStorage;
    renderer: OfficeRenderer;
    runJob: RunHitMapJob;
    limits: { maxFileBytes: number; maxVersions: number };
    /** The conversation reads and writes of a restore, for this request (its encryption key). */
    conversations: (req: Request) => Pick<RestoreDeps, 'readMessages' | 'appendRow'>;
}

const KEY_TEXT = 'file is the storage key of one of your files.';
const PreviewQuery = queryOf({
    file: worded(KEY_TEXT).min(1, KEY_TEXT).max(1024, KEY_TEXT),
    part: choice(['pdf', 'map'], 'part is pdf or map.'),
}, 'A file preview');
const RestoreBody = bodyOf({
    file: worded(KEY_TEXT).min(1, KEY_TEXT).max(1024, KEY_TEXT),
    conversationId: worded('conversationId is the id of the conversation.').min(1, 'conversationId is the id of the conversation.').max(200, 'conversationId is the id of the conversation.'),
}, 'Restoring a version');

const notFound = (): Error => new HttpError(404, 'file_not_found', 'File not found');

/** The direct-chat conversation store, read and written with this request's encryption key. */
function realConversations(req: Request): Pick<RestoreDeps, 'readMessages' | 'appendRow'> {
    const agentStore = nodeRequire('../stores/agentStore.js') as {
        getDirectConversation: (id: string, userId: string, o: Record<string, unknown>) => Promise<{ messages?: unknown[] } | null>;
        placeDirectConversationTurn: (id: string, turn: Record<string, unknown>, userId: string, meta: null, o: Record<string, unknown>) => Promise<boolean>;
        updateDirectConversation: (id: string, messages: unknown[], userId: string, meta: null, o: Record<string, unknown>) => Promise<unknown>;
    };
    const { turnMark } = nodeRequire('../stores/agent/conversationTurns.js') as { turnMark: () => Record<string, string> };
    const enc = { encryptionKey: (req.session as unknown as { encryptionKey?: string | null })?.encryptionKey || null };
    return {
        readMessages: async (id, userId) => {
            const conv = await agentStore.getDirectConversation(id, userId, { restore: false, ...enc }).catch(() => null);
            return conv && Array.isArray(conv.messages) ? conv.messages as Array<Record<string, unknown>> : null;
        },
        appendRow: async (id, userId, row, { anchorId, messages }) => {
            const placed = anchorId !== null && await agentStore.placeDirectConversationTurn(id, { rows: [row], anchorId, ...turnMark() }, userId, null, enc);
            if (!placed) await agentStore.updateDirectConversation(id, [...messages, row], userId, null, enc);
        },
    };
}

function defaults(): FilePreviewDeps {
    const worker = nodeRequire('../core/documents/ooxml/worker.mts') as typeof import('../core/documents/ooxml/worker.mts');
    const limits = officeEditLimits();
    return {
        requireAuth: lazyGate(() => (nodeRequire('../auth/permissions.js') as { requireAuth: RequestHandler }).requireAuth, { axis: 'auth' }),
        storage: nodeRequire('../stores/storageStore.js') as OfficeStorage,
        renderer: defaultOfficeRenderer(),
        runJob: (request) => worker.runOoxmlJob(request),
        limits: { maxFileBytes: limits.maxFileBytes, maxVersions: limits.maxVersions },
        conversations: realConversations,
    };
}

async function bytesOf(key: string, userId: string, deps: FilePreviewDeps): Promise<Buffer> {
    try {
        return await readOwnFile(key, userId, deps.storage, deps.limits.maxFileBytes);
    } catch (err) {
        if (err instanceof OfficeFileUnavailable) throw notFound();
        throw err;
    }
}

async function sendPdf(res: Response, key: string, userId: string, format: string, deps: FilePreviewDeps): Promise<void> {
    const made = await pdfPreviewOf({ bytes: await bytesOf(key, userId, deps), format, ownerPrefix: `users/${userId}/` }, deps.renderer);
    // Answered here, not thrown: a server without a renderer is a normal state, not an error to log.
    if (made.status === 'unavailable') return void res.status(503).json({ code: 'renderer_unavailable', error: 'No preview can be made of this file here.' });
    if (made.status !== 'ready') {
        res.status(202).json({ status: made.status, position: made.position ?? null, retryAfterMs: retryAfterMs(made.position) });
        return;
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    // nosemgrep: ajinabraham.njsscan.xss.xss_node.express_xss -- a PDF sent with its own Content-Type, not HTML built from the request
    res.send(made.pdf);
}

export function makeFilePreviewsRouter(over: Partial<FilePreviewDeps> = {}): Router {
    const deps: FilePreviewDeps = { ...defaults(), ...over };
    const router = express.Router();

    router.get('/', deps.requireAuth, validate({ query: PreviewQuery }), async (req: Request, res: Response) => {
        const userId = String((req.session as unknown as Session).user.id);
        const query = req.query as { file: string; part: 'pdf' | 'map' };
        const key = ownStorageKey(query.file, userId);
        if (!key) throw notFound();
        const format = previewFormatOf(key);
        if (query.part === 'map') {
            if (format !== 'pptx' && format !== 'pptm') return void res.json({ selectable: false, pages: [] });
            return void res.json(await hitMapOf({ bytes: await bytesOf(key, userId, deps), format }, deps.runJob));
        }
        if (!format) throw new HttpError(415, 'preview_unsupported', 'There is no preview for this kind of file.');
        await sendPdf(res, key, userId, format, deps);
    });

    router.post('/restore', deps.requireAuth, validate({ body: RestoreBody }), async (req: Request, res: Response) => {
        const userId = String((req.session as unknown as Session).user.id);
        const body = req.body as { file: string; conversationId: string };
        const key = ownStorageKey(body.file, userId);
        if (!key) throw notFound();
        const { card, row } = await restoreFileVersion({ key, conversationId: body.conversationId, userId }, { ...deps.conversations(req), storage: deps.storage, limits: deps.limits });
        res.json({ card, message: row });
    });

    return router;
}
