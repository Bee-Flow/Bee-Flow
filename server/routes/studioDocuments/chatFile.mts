/**
 * The Download of a file card in the chat. Mounted by routes/studioDocuments.js.
 *
 *   GET /:id/chat-file?file=<storage key>&built=<fingerprint>&name=<file name>
 *
 * A file the chat built (a Word document, a workbook, a deck) is a file in storage and a document in Documents, and the
 * person changes the document afterwards (an edit in the editor, a follow-up in the chat). The card must not keep
 * serving the old file: this answers with
 *
 *   - the stored file, while the document is as it was built (`built` is the document's fingerprint when the tool
 *     finished, core/documents/chatFileVersion.mts): a workbook's file has number formats and conditional formatting
 *     that an export from the editor cannot carry;
 *   - the export of the document as it currently stands otherwise, through the exporters of the download routes of the document
 *     (docx, sheet.xlsx, pptx; a PDF card of document_download a fresh PDF), under the name on the card;
 *   - the stored file again when the document is gone, cannot be read by this person or cannot be exported.
 *
 * The document is read with the caller's own access, so a document of somebody else exports nothing; the stored file
 * is only served from the caller's own storage prefix, as the storage proxy does.
 */
import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const log = nodeRequire('../../telemetry/log.js') as { warn: (...args: unknown[]) => void };
const { lazyGate } = nodeRequire('../../auth/gateMeta.js') as { lazyGate: (load: () => RequestHandler, meta: Record<string, unknown>) => RequestHandler };
const { notFound } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');
const { contentDisposition } = nodeRequire('../../core/http/contentDisposition.js') as { contentDisposition: (name: string) => string };

type Session = { user: { id: string, organizationId?: string | null }, connectorOrgId?: string | null };
export interface ChatFileDoc { id: string; name: string; docType: string; userId?: string; bodyHtml?: string; [key: string]: unknown }
interface Exported { buffer: Buffer; contentType: string }
export interface StoredFile { stream: NodeJS.ReadableStream; contentType?: string; contentLength?: number }

export type ChatFileDeps = {
    store?: () => { getDocument: (id: string, userId: string) => Promise<ChatFileDoc | null> },
    requireAuth?: RequestHandler,
    /** The fingerprint of the document as it currently stands (core/documents/chatFileVersion.mts). */
    fingerprint?: (doc: ChatFileDoc) => Promise<string>,
    /** A page as a Word file. */
    renderPage?: (doc: ChatFileDoc, orgId: string | null) => Promise<Exported>,
    /** A workbook as an Excel file. */
    renderWorkbook?: (doc: ChatFileDoc) => Promise<Exported>,
    /** A deck as a PowerPoint file; the request carries the reader the images are resolved for. */
    renderPresentation?: (req: Request, doc: ChatFileDoc) => Promise<Exported>,
    /** A designed document or a page as a PDF (the card of document_download format "pdf"). */
    renderPdf?: (doc: ChatFileDoc, orgId: string | null) => Promise<Exported>,
    storage?: { isAvailable: () => boolean, streamFile: (key: string) => Promise<StoredFile> },
};

const EXTENSIONS: Record<string, string> = { page: 'docx', spreadsheet: 'xlsx', presentation: 'pptx' };

/** One query value, as a string (a repeated parameter is not one). */
const one = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The caller's own storage key (what the storage proxy would serve them), or '' for anything else. */
export function ownStorageKey(raw: unknown, userId: string): string {
    const key = one(raw);
    if (!key || key.length > 1024 || key.startsWith('/') || key.includes('\\') || key.includes('\0')) return '';
    if (key.split('/').some((segment) => segment === '..' || segment === '.' || segment === '')) return '';
    return key.startsWith(`users/${userId}/`) ? key : '';
}

/** A file name of the card as a safe download name with the extension of what is served. */
export function downloadName(raw: unknown, extension: string, fallback: string): string {
    const base = one(raw).replace(/[\\/\0-\x1f\x7f]+/g, ' ').trim().slice(0, 200);
    const name = base || fallback;
    return name.toLowerCase().endsWith(`.${extension}`) ? name : `${name.replace(/\.[A-Za-z0-9]{1,5}$/, '')}.${extension}`;
}

/** A PDF card is served as a PDF of the document, whatever kind of document it is (a spreadsheet has none). */
const wantsPdf = (key: string, doc: ChatFileDoc): boolean => key.toLowerCase().endsWith('.pdf') && doc.docType !== 'spreadsheet';

async function realPdf(doc: ChatFileDoc, orgId: string | null): Promise<Exported> {
    const { renderFilledDocument } = nodeRequire('../../core/documents/renderFilledDocument.js') as {
        renderFilledDocument(a: Record<string, unknown>): Promise<Exported>;
    };
    return renderFilledDocument({ document: doc, orgId, format: 'pdf' });
}

function realFingerprint(doc: ChatFileDoc): Promise<string> {
    return (nodeRequire('../../core/documents/chatFileVersion.mts') as typeof import('../../core/documents/chatFileVersion.mts')).documentFingerprint(doc);
}

export function makeChatFileRouter(deps: ChatFileDeps = {}): Router {
    const router = express.Router({ mergeParams: true });
    const store = deps.store || (() => nodeRequire('../../stores/documentStore.js') as ReturnType<NonNullable<ChatFileDeps['store']>>);
    const requireAuth = deps.requireAuth || lazyGate(() => (nodeRequire('../../auth/permissions.js') as { requireAuth: RequestHandler }).requireAuth, { axis: 'auth' });
    const fingerprint = deps.fingerprint || realFingerprint;
    const storageOf = () => deps.storage || (nodeRequire('../../stores/storageStore.js') as NonNullable<ChatFileDeps['storage']>);
    const renderPage = deps.renderPage || ((doc, orgId) => (nodeRequire('./wordFile.mts') as typeof import('./wordFile.mts')).renderPageAsWord(doc as never, orgId));
    const renderWorkbook = deps.renderWorkbook || ((doc) => (nodeRequire('../../core/documents/sheetExport.js') as { buildSheetWorkbook: (d: unknown) => Promise<Exported> }).buildSheetWorkbook(doc));
    const renderPresentation = deps.renderPresentation;
    const renderPdf = deps.renderPdf || realPdf;

    /** The document as a file of its kind, or null when it has no export (another kind, an empty deck, a sheet without tabs). */
    async function exportOf(req: Request, doc: ChatFileDoc, key: string): Promise<{ out: Exported, extension: string } | null> {
        const session = req.session as unknown as Session;
        const orgId = session.connectorOrgId || session.user.organizationId || null;
        if (wantsPdf(key, doc)) return { out: await renderPdf(doc, orgId), extension: 'pdf' };
        const extension = EXTENSIONS[doc.docType];
        if (!extension) return null;
        if (doc.docType === 'page') return { out: await renderPage(doc, orgId), extension };
        if (doc.docType === 'spreadsheet') return { out: await renderWorkbook(doc), extension };
        if (!renderPresentation || !doc.bodyHtml || !doc.bodyHtml.trim()) return null;
        return { out: await renderPresentation(req, doc), extension };
    }

    async function sendStored(res: Response, key: string, name: string): Promise<void> {
        const storage = storageOf();
        if (!storage.isAvailable()) throw notFound('file_not_found', 'File not found');
        const file = await storage.streamFile(key).catch(() => null);
        if (!file) throw notFound('file_not_found', 'File not found');
        res.setHeader('Content-Type', file.contentType || 'application/octet-stream');
        res.setHeader('Content-Disposition', contentDisposition(name));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        if (file.contentLength) res.setHeader('Content-Length', String(file.contentLength));
        const { sendStream } = nodeRequire('../../core/http/sendStream.js') as { sendStream: (s: unknown, r: Response) => void };
        sendStream(file.stream, res);
    }

    router.get('/:id/chat-file', requireAuth, async (req: Request<{ id: string }>, res: Response) => {
        const userId = String((req.session as unknown as Session).user.id);
        const key = ownStorageKey(req.query.file, userId);
        const built = one(req.query.built);
        const doc = await store().getDocument(req.params.id, userId).catch(() => null);
        const storedName = downloadName(req.query.name, key.split('.').pop() || 'bin', 'download');

        // As built: the stored file, formatting and all.
        if (doc && key && built && built === await fingerprint(doc).catch(() => '')) return sendStored(res, key, storedName);

        // Changed since (or old card without a fingerprint): the document as it currently stands.
        if (doc) {
            try {
                const made = await exportOf(req, doc, key);
                if (made) {
                    res.set('Content-Type', made.out.contentType);
                    res.set('Content-Disposition', contentDisposition(downloadName(req.query.name, made.extension, doc.name)));
                    res.set('X-Content-Type-Options', 'nosniff');
                    res.set('Cache-Control', 'private, no-store');
                    // nosemgrep: ajinabraham.njsscan.xss.xss_node.express_xss -- a file sent as an attachment with its own Content-Type, not HTML built from the request
                    return void res.send(made.out.buffer);
                }
            } catch (e) {
                // Whatever fails here, the file as built is still there for the person.
                log.warn('[StudioDocuments] a chat file could not be exported, serving the stored file:', (e as Error).message);
            }
        }

        // The document is gone, unreadable for this person, or has no export: the file as built.
        if (key) return sendStored(res, key, storedName);
        throw notFound('document_not_found', 'Document not found');
    });

    return router;
}
