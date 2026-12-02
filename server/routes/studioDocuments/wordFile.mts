/**
 * A PAGE as a Word file. Mounted by routes/studioDocuments.js.
 *
 *   GET /:id/docx   the page, in the organisation's Word house style, to download
 *
 * A reader of the page may download it (owner, shared, project); anyone else
 * gets the 404. Only a page: a designed document's layout does not survive the
 * step to Word, a presentation and a spreadsheet have their own file.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const log = nodeRequire('../../telemetry/log.js') as { warn: (...args: unknown[]) => void };
const { lazyGate } = nodeRequire('../../auth/gateMeta.js') as { lazyGate: (load: () => RequestHandler, meta: Record<string, unknown>) => RequestHandler };
const { HttpError, notFound, badRequest } = nodeRequire('../../core/http/errors.js') as typeof import('../../shared/httpErrors.js');

export interface Doc { id: string, name: string, docType: string, bodyHtml: string, css: string }
export interface Rendered { buffer: Buffer, contentType: string }
type RenderInput = { content: string, contentFormat: 'html', title: string, format: 'docx', marking: unknown, docxStyle: unknown };
type Deps = {
    store?: () => { getDocument: (id: string, userId: string) => Promise<Doc | null> },
    requireAuth?: RequestHandler,
    render?: (input: RenderInput) => Promise<Rendered>,
    /** The organisation's Word style, or null for the neutral look. */
    styleOf?: (orgId: string | null) => Promise<unknown>,
    /** The marking of generated content the organisation switched on, or null. */
    markingOf?: (orgId: string | null) => Promise<unknown>,
};

async function wordStyleOf(orgId: string | null): Promise<unknown> {
    const { resolveHouseStyle, buildDocxStylingFromHouseStyle } = nodeRequire('../../core/documents/docxHouseStyle.js') as {
        resolveHouseStyle: (orgId: string | null, id: null) => Promise<unknown>, buildDocxStylingFromHouseStyle: (style: unknown) => unknown,
    };
    const style = await resolveHouseStyle(orgId, null);
    return style ? buildDocxStylingFromHouseStyle(style) : null;
}

async function orgMarkingOf(orgId: string | null): Promise<unknown> {
    if (!orgId) return null;
    try {
        const { resolveMarking } = nodeRequire('../../compliance/marking.js') as { resolveMarking: (orgId: string, o: { provider: string }) => Promise<unknown> };
        return await resolveMarking(orgId, { provider: 'document' });
    } catch (e) {
        log.warn('[StudioDocuments] Marking lookup failed, Word file unmarked:', (e as Error).message);
        return null;
    }
}

/** The page's text as Word reads it; a diagram (drawn by script in the editor) as its source. */
function bodyOf(doc: Doc): string {
    const { forCompose } = nodeRequire('../../core/documents/pageDocument.js') as { forCompose: (d: Doc) => Doc };
    return forCompose(doc).bodyHtml || '';
}

/** A refusal of the renderer (nothing to render, too large) as the client's error; anything else stays a 500. */
function refusalOf(e: unknown): unknown {
    const err = e as { errorClass?: string, message?: string };
    return err.errorClass ? new HttpError(400, err.errorClass, String(err.message)) : e;
}

/** The page as a Word file, in the organisation's house style (the download and the chat card's live download render alike). */
export function makeWordRenderer(deps: Pick<Deps, 'render' | 'styleOf' | 'markingOf'> = {}): (doc: Doc, orgId: string | null) => Promise<Rendered> {
    const render = deps.render || ((input: RenderInput) => (nodeRequire('../../core/documents/render/documentRenderer.js') as { renderDocument: (i: RenderInput) => Promise<Rendered> }).renderDocument(input));
    const styleOf = deps.styleOf || wordStyleOf;
    const markingOf = deps.markingOf || orgMarkingOf;
    return async (doc, orgId) => render({
        content: bodyOf(doc), contentFormat: 'html', title: '', format: 'docx',
        marking: await markingOf(orgId), docxStyle: await styleOf(orgId),
    }).catch((e: unknown) => { throw refusalOf(e); });
}

export const renderPageAsWord = makeWordRenderer();

export function makeWordFileRouter(deps: Deps = {}): Router {
    const router = express.Router({ mergeParams: true });
    const store = deps.store || (() => nodeRequire('../../stores/documentStore.js') as ReturnType<NonNullable<Deps['store']>>);
    const requireAuth = deps.requireAuth || lazyGate(() => (nodeRequire('../../auth/permissions.js') as { requireAuth: RequestHandler }).requireAuth, { axis: 'auth' });
    const renderWord = makeWordRenderer(deps);

    router.get('/:id/docx', requireAuth, async (req: Request<{ id: string }>, res: Response) => {
        const session = req.session as unknown as { user: { id: string, organizationId?: string | null }, connectorOrgId?: string | null };
        const doc = await store().getDocument(req.params.id, String(session.user.id));
        if (!doc) throw notFound('document_not_found', 'Document not found');
        if (doc.docType !== 'page') throw badRequest('document_not_page', 'Only a page can be downloaded as a Word file.');
        const orgId = session.connectorOrgId || session.user.organizationId || null;
        const out = await renderWord(doc, orgId);
        const { documentFileName } = nodeRequire('../../core/documents/renderFilledDocument.js') as {
            documentFileName: (raw: string, fallback?: string, extension?: string) => string,
        };
        res.set('Content-Type', out.contentType);
        res.set('Content-Disposition', `attachment; filename="${documentFileName(doc.name, 'page', 'docx')}"`);
        // nosemgrep: ajinabraham.njsscan.xss.xss_node.express_xss -- a Word file sent as an attachment with its own Content-Type, not HTML built from the request
        res.send(out.buffer);
    });

    return router;
}

export const wordFileRouter: Router = makeWordFileRouter();
