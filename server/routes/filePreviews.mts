/**
 * The file panel beside the chat: the picture of a person's file and what can be selected on it.
 * Mounted at /api/file-previews by index.js.
 *
 *   GET  /?file=<storage key>&part=pdf[&priority=background]
 *        200 application/pdf  the file itself (a PDF) or what the renderer made of it (an Office file); the
 *            ask waits up to PDF_FIRST_WAIT_MS on a conversion on its way, so a small file comes back at once
 *        202 { status: 'queued'|'rendering'|'busy', position, retryAfterMs }  ask again after retryAfterMs
 *        503 { code: 'renderer_unavailable' }  nothing here turns this file into a picture
 *        415 { code: 'preview_unsupported' | 'preview_too_large' }  not a PDF, Word, Excel or PowerPoint
 *            file, or larger than the converter takes
 *        422 { code: 'preview_failed', retryAfterMs }  the converter could not make a picture of this file
 *   GET  /?file=<storage key>&part=map[&refs=p:<id>,p:<id> | &quote=<text>&page=<n>]
 *        200 the hit map (core/documents/ooxml/pptx/hitMap.mts) plus `selectable: true` for a
 *            presentation; for a Word file with `refs`, the text of those paragraphs as well
 *            (core/documents/preview/wordParagraphs.mts: the panel outlines a changed paragraph
 *            by finding it on the page); for a Word file with `quote` and `page` (text selected on
 *            that page) the text of the paragraphs it lies in, so the panel marks every line of them;
 *            { selectable: false, pages: [] } for every other file
 *   GET  /?file=<storage key>&part=grid&sheet=<name>&rowsFrom=<n>&rowsTo=<n>
 *        200 a window of rows of a workbook's sheet for the panel's own grid, its values in the
 *            person's language (their preferred locale, else the request's Accept-Language)
 *            (core/documents/preview/gridSource.mts; the first sheet without `sheet`; at most
 *            OFFICE_GRID_MAX_ROWS rows per window, ooxml/limits.mts)
 *        422 { code: 'grid_unreadable' }   the sheet is not there or the workbook cannot be read
 *        415 { code: 'preview_unsupported' }  not a workbook
 *   POST /drafts, DELETE /drafts?file=<key>
 *        a file still in the composer, kept a short while under users/<id>/drafts/ (routes/filePreviewDrafts.mts)
 *   POST /restore { file, conversationId }
 *        200 { card, message }  that version stored again as the newest, and the chat row that carries it
 *            (usecases/files/restoreFileVersion.mts)
 *
 * Who sees what: only a key under the caller's own users/<id>/ prefix, the rule of the storage proxy
 * and of a chat file card's Download (routes/studioDocuments/chatFile.mts ownStorageKey), or a version
 * of a library file the caller may read (its document's read rule; core/documents/libraryFileSource.mts).
 * Any other key, a missing file and a file of another person all answer 404 alike. The renderer is the seam
 * of core/documents/preview/previewSource.mts.
 */
import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import { OfficeFileUnavailable, readOwnFile, type OfficeStorage } from '../core/documents/officeFileVersions.mts';
import { officeEditLimits, officeGridMaxRows } from '../core/documents/ooxml/limits.mts';
import { gridWindowOf, GRID_FORMATS } from '../core/documents/preview/gridSource.mts';
import {
    defaultOfficeRenderer, hitMapOf, pdfPreviewWithin, previewFormatOf, retryAfterMs, type OfficeRenderer, type RenderResult, type RunHitMapJob,
} from '../core/documents/preview/previewSource.mts';
import { paragraphRefsOf, quoteParagraphsOf, wordParagraphsOf } from '../core/documents/preview/wordParagraphs.mts';
import { restoreFileVersion, type RestoreDeps } from '../usecases/files/restoreFileVersion.mts';
import { ownStorageKey } from './studioDocuments/chatFile.mts';
import { isLibraryFileKey, previewSourceOf } from '../core/documents/libraryFileSource.mts';
import { makeFilePreviewDraftsRouter, type FilePreviewDraftDeps } from './filePreviewDrafts.mts';
import { personLocale } from '../i18n/personLocale.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { queryOf, bodyOf, worded, choice, wholeNumber } = nodeRequire('../core/http/schemaParts.js') as {
    queryOf: (shape: Record<string, unknown>, what: string) => import('zod').ZodType;
    bodyOf: (shape: Record<string, unknown>, what: string) => import('zod').ZodType;
    worded: (message: string) => import('zod').ZodString;
    choice: (values: string[], message: string) => import('zod').ZodType;
    wholeNumber: (message: string, bounds?: { min?: number; max?: number }) => import('zod').ZodType;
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
    /** The language the person reads in, for the grid's numbers and dates. */
    localeOf: (req: Request, userId: string) => Promise<string>;
    /** What the drafts of files still in the composer use (routes/filePreviewDrafts.mts); the real ones when absent. */
    drafts?: Partial<Omit<FilePreviewDraftDeps, 'requireAuth'>>;
    /** How long the PDF ask waits on a conversion on its way before it answers 202; PDF_FIRST_WAIT_MS when absent. */
    pdfWaitMs?: number;
}

/**
 * The PDF ask waits this long on a conversion on its way, so a small file (about half a second) is answered with its
 * PDF at once instead of a 202 and a second ask; a longer one still answers 202 with when to ask again.
 */
export const PDF_FIRST_WAIT_MS = 1500;

const KEY_TEXT = 'file is the storage key of one of your files.';
const QUOTE_TEXT = 'quote is text selected on a page of the file, at most 2000 characters.';
const PreviewQuery = queryOf({
    file: worded(KEY_TEXT).min(1, KEY_TEXT).max(1024, KEY_TEXT),
    part: choice(['pdf', 'map', 'grid'], 'part is pdf, map or grid.'),
    sheet: worded('sheet is the name of a sheet of the workbook.').min(1, 'sheet is the name of a sheet of the workbook.').max(100, 'sheet is the name of a sheet of the workbook.').optional(),
    rowsFrom: wholeNumber('rowsFrom is the first row to send, from 1.', { min: 1, max: 1_048_576 }).optional(),
    rowsTo: wholeNumber('rowsTo is the last row to send, from 1.', { min: 1, max: 1_048_576 }).optional(),
    refs: worded('refs is a comma-separated list of paragraph refs such as p:1A2B3C4D.').max(4000, 'refs is a comma-separated list of paragraph refs such as p:1A2B3C4D.').optional(),
    quote: worded(QUOTE_TEXT).min(1, QUOTE_TEXT).max(2000, QUOTE_TEXT).optional(),
    page: wholeNumber('page is the page the quote was selected on, from 1.', { min: 1, max: 100_000 }).optional(),
    // A miniature asks ahead of need (background): the converter serves everybody who opened a file first.
    priority: choice(['interactive', 'background'], 'priority is interactive or background.').optional(),
}, 'A file preview');

const GRID_FIRST_WINDOW = 100;
const RestoreBody = bodyOf({
    file: worded(KEY_TEXT).min(1, KEY_TEXT).max(1024, KEY_TEXT),
    conversationId: worded('conversationId is the id of the conversation.').min(1, 'conversationId is the id of the conversation.').max(200, 'conversationId is the id of the conversation.'),
}, 'Restoring a version');

const notFound = (): Error => new HttpError(404, 'file_not_found', 'File not found');

/** A key of the caller's own files, or of a library file (its document's read rule decides when it is read); '' for anything else. */
function fileKeyOf(raw: unknown, userId: string): string {
    const own = ownStorageKey(raw, userId);
    if (own) return own;
    return typeof raw === 'string' && isLibraryFileKey(raw) ? raw : '';
}

/** The direct-chat conversation store, read and written with this request's encryption key. */
export function realConversations(req: Request): Pick<RestoreDeps, 'readMessages' | 'appendRow'> {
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

/** The person's language (../i18n/personLocale.mts). */
export { personLocale };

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
        localeOf: (req, userId) => personLocale(req, userId),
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

/** Every answer but the PDF itself. Answered here, not thrown: no renderer, or a file it cannot read, is a normal state, not an error to log. */
export function sendNotReady(res: Response, made: Exclude<RenderResult, { status: 'ready' }>): void {
    if (made.status === 'unavailable') return void res.status(503).json({ code: 'renderer_unavailable', error: 'No preview can be made of this file here.' });
    if (made.status === 'unsupported') {
        const tooLarge = made.reason === 'too_large';
        return void res.status(415).json({ code: tooLarge ? 'preview_too_large' : 'preview_unsupported', error: tooLarge ? 'This file is too large for a preview.' : 'There is no preview for this kind of file.' });
    }
    if (made.status === 'failed') return void res.status(422).json({ code: 'preview_failed', error: 'The preview could not be made.', retryAfterMs: made.retryAfterMs ?? null });
    res.status(202).json({ status: made.status, position: made.position ?? null, retryAfterMs: retryAfterMs(made.position, made.retryAfterMs) });
}

async function sendPdf(res: Response, ask: { key: string; userId: string; format: string; priority?: 'interactive' | 'background' }, deps: FilePreviewDeps): Promise<void> {
    const { key, userId, format, priority } = ask;
    // A sealed library file is cached under its keyed id, its picture encrypted (core/documents/libraryFileSource.mts).
    const source = await previewSourceOf(key, userId, () => bytesOf(key, userId, deps), notFound);
    const input = { ...source, format, ownerPrefix: `users/${userId}/`, ...(priority === 'background' ? { priority } : {}) };
    const made = await pdfPreviewWithin(input, deps.renderer, { waitMs: deps.pdfWaitMs ?? PDF_FIRST_WAIT_MS });
    if (made.status !== 'ready') return sendNotReady(res, made);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    // nosemgrep: ajinabraham.njsscan.xss.xss_node.express_xss -- a PDF sent with its own Content-Type, not HTML built from the request
    res.send(made.pdf);
}

type PreviewQueryShape = {
    file: string; part: 'pdf' | 'map' | 'grid'; sheet?: string; rowsFrom?: number; rowsTo?: number; refs?: string; quote?: string; page?: number;
    priority?: 'interactive' | 'background';
};

const WORD_FORMATS = new Set(['docx', 'docm']);

/** The rows a grid window asks for, kept to OFFICE_GRID_MAX_ROWS (0 = no limit). */
export function gridRows(query: Pick<PreviewQueryShape, 'rowsFrom' | 'rowsTo'>, max = officeGridMaxRows()): { rowsFrom: number; rowsTo: number } {
    const rowsFrom = query.rowsFrom ?? 1;
    const asked = Math.max(rowsFrom, query.rowsTo ?? rowsFrom + GRID_FIRST_WINDOW - 1);
    return { rowsFrom, rowsTo: max > 0 ? Math.min(asked, rowsFrom + max - 1) : asked };
}

async function sendGrid(req: Request, res: Response, file: { storageKey: string; userId: string; format: string }, query: PreviewQueryShape, deps: FilePreviewDeps): Promise<void> {
    const { format } = file;
    if (!GRID_FORMATS.has(format)) throw new HttpError(415, 'preview_unsupported', 'Only a workbook is shown as a grid.');
    const locale = await deps.localeOf(req, file.userId);
    const answer = await gridWindowOf({ bytes: await bytesOf(file.storageKey, file.userId, deps), format, sheet: query.sheet ?? null, ...gridRows(query), locale }, deps);
    if (answer.status === 'failed') throw new HttpError(422, 'grid_unreadable', answer.message);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(answer.grid);
}

async function sendMap(res: Response, file: { key: string; userId: string; format: string | null }, query: PreviewQueryShape, deps: FilePreviewDeps): Promise<void> {
    const { key, userId, format } = file;
    const word = !!format && WORD_FORMATS.has(format);
    if (word && query.quote) {
        return void res.json(await quoteParagraphsOf(await bytesOf(key, userId, deps), { quote: query.quote, page: query.page ?? 1 }, deps.runJob));
    }
    const paragraphs = word ? paragraphRefsOf(query.refs) : [];
    if (paragraphs.length) return void res.json(await wordParagraphsOf(await bytesOf(key, userId, deps), paragraphs, deps.runJob));
    if (format !== 'pptx' && format !== 'pptm') return void res.json({ selectable: false, pages: [] });
    res.json(await hitMapOf({ bytes: await bytesOf(key, userId, deps), format }, deps.runJob));
}

export function makeFilePreviewsRouter(over: Partial<FilePreviewDeps> = {}): Router {
    const deps: FilePreviewDeps = { ...defaults(), ...over };
    const router = express.Router();

    router.get('/', deps.requireAuth, validate({ query: PreviewQuery }), async (req: Request, res: Response) => {
        const userId = String((req.session as unknown as Session).user.id);
        const query = req.query as unknown as PreviewQueryShape;
        const key = fileKeyOf(query.file, userId);
        if (!key) throw notFound();
        const format = previewFormatOf(key);
        if (query.part === 'map') return void await sendMap(res, { key, userId, format }, query, deps);
        if (!format) throw new HttpError(415, 'preview_unsupported', 'There is no preview for this kind of file.');
        if (query.part === 'grid') return void await sendGrid(req, res, { storageKey: key, userId, format }, query, deps);
        await sendPdf(res, { key, userId, format, priority: query.priority }, deps);
    });

    router.post('/restore', deps.requireAuth, validate({ body: RestoreBody }), async (req: Request, res: Response) => {
        const userId = String((req.session as unknown as Session).user.id);
        const body = req.body as { file: string; conversationId: string };
        const key = fileKeyOf(body.file, userId);
        if (!key) throw notFound();
        const { card, row } = await restoreFileVersion({ key, conversationId: body.conversationId, userId }, { ...deps.conversations(req), storage: deps.storage, limits: deps.limits });
        res.json({ card, message: row });
    });

    // A Word, Excel or PowerPoint file still in the composer, kept a short while so the panel can show it before sending.
    router.use('/drafts', makeFilePreviewDraftsRouter({ requireAuth: deps.requireAuth, ...deps.drafts }));

    return router;
}
