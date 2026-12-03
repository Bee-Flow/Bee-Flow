import { API_BASE, authFetch } from '../../utils/helpers';
import type { LibraryFilters } from './documentQueries';
import type { NewDocumentInput } from './library/useLibrary';
import { logger } from '../../utils/logger';
import { request, RefusedError } from '../../api/mutate';

/**
 * Client for /api/studio-documents.
 *
 * The prefix is `studio-documents`, not `documents`: that one belongs to the
 * legacy mobile "Generated PDFs" lister (server/routes/documents.js), whose
 * `/list` a `/:id` route here would swallow. See the header of
 * server/routes/studioDocuments.js.
 */
// `/api` is part of the path, NOT of API_BASE. In a production build API_BASE
// is the EMPTY STRING (relative URLs behind the nginx proxy), so omitting it
// here resolved to `/studio-documents`, which the SPA catch-all answered with
// index.html and a 200 — `res.json()` then threw and every call died with
// "Cannot read properties of null". Dev hid it completely: there API_BASE is
// `http://host:3001`, which 404s loudly. Every other API module in this app
// writes `${API_BASE}/api/...` for exactly this reason.
const BASE = `${API_BASE}/api/studio-documents`;

interface ApiError extends Error {
    status?: number;
    code?: string;
    conflict?: unknown;
    conflictVersionId?: string;
}

async function asJson(res: Response, fallback: string) {
    let body = null;
    try { body = await res.json(); } catch (err) { logger.debug('empty or non-JSON body', err); }
    if (!res.ok) {
        const err: ApiError = new Error((body && body.error) || fallback);
        err.status = res.status;
        err.code = body && body.code;
        // A stale save the server could not merge: the parts to compare.
        if (body && body.conflict) err.conflict = body.conflict;
        // A page that went live meanwhile: the version that keeps the refused text.
        if (body && body.conflictVersionId) err.conflictVersionId = body.conflictVersionId;
        throw err;
    }
    // A 2xx whose body will not parse is not "no data" — it is the wrong
    // endpoint answering. Returning null here let every caller die on
    // `body.document` with "Cannot read properties of null", which says
    // nothing about the URL being wrong. Say what actually happened.
    if (body === null) {
        const err: ApiError = new Error(`${fallback} — the server answered ${res.status} with a body that is not JSON.`);
        err.status = res.status;
        err.code = 'not_json';
        throw err;
    }
    return body;
}

/** A list filter worth sending: an empty folderId means "the root folder", any other empty value means no filter. */
const sentFilter = ([key, value]: [string, unknown]) => value !== undefined && value !== null && (value !== '' || key === 'folderId');

/**
 * One page of the library with the total and the names of the people on it
 * (owner, last editor). `archived: '1'` lists the caller's archive.
 */
export async function listDocumentsPage(filters: Partial<Omit<LibraryFilters, 'archived'>> & { archived?: string } = {}) {
    const query = new URLSearchParams(Object.entries(filters).filter(sentFilter).map(([k, v]) => [k, String(v)]));
    const res = await authFetch(query.size ? `${BASE}?${query}` : BASE);
    const body = await asJson(res, 'Failed to load documents');
    // `notebooks` / `spreadsheets`: whether this reader may have (and start) them.
    return {
        documents: body.documents || [], total: Number(body.total) || 0, people: body.people || {},
        notebooks: body.notebooks === true, spreadsheets: body.spreadsheets === true,
        // Every category in use, not only those on this page.
        categories: Array.isArray(body.categories) ? (body.categories as string[]) : undefined,
        // A name search could not open every sealed file name (the server's search window).
        searchCut: body.searchCut === true,
    };
}

/** Start a spreadsheet: the server makes the table for its cells, then the document. */
interface CreateSpreadsheetArgs {
    name?: string;
    folderId?: string | undefined;
    /** Open the one started here before and never touched, instead of a second one. */
    reuseBlank?: boolean;
}

export async function createSpreadsheet({ name, folderId, reuseBlank }: CreateSpreadsheetArgs = {}) {
    const res = await authFetch(`${BASE}/sheets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, ...(folderId ? { folderId } : {}), ...(reuseBlank ? { reuseBlank } : {}) }),
    });
    return (await asJson(res, 'The spreadsheet could not be started')).document;
}

export async function listDocuments(filters: object = {}) {
    const query = new URLSearchParams(Object.entries(filters).filter(([,v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
    const res = await authFetch(query.size ? `${BASE}?${query}` : BASE);
    const body = await asJson(res, 'Failed to load documents');
    return body.documents || [];
}

/**
 * The caller's documents WITH the placeholders each one carries.
 *
 * What the automation step's and the app action's document pickers list: a name
 * alone does not tell an author which values a template wants, and asking them
 * to open the document in another tab to find out is how a value ends up bound
 * to a placeholder that does not exist.
 */
export async function listTemplates(filters: Record<string, string | number> = {}) {
    const query = new URLSearchParams(Object.entries(filters).map(([k, v]) => [k, String(v)]));
    const res = await authFetch(`${BASE}/templates${query.size ? `?${query}` : ''}`);
    const body = await asJson(res, 'Failed to load document templates');
    return body.templates || [];
}

export async function getDocument(id: string) {
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}`);
    const body = await asJson(res, 'Failed to load document');
    return body.document;
}

/** A document with the names of its owner and last editor. */
export async function getDocumentView(id: string) {
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}`);
    const body = await asJson(res, 'Failed to load document');
    return { document: body.document, people: body.people || {} };
}

export async function createDocument(input: NewDocumentInput | {} = {}) {
    const res = await authFetch(BASE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
    });
    const body = await asJson(res, 'Failed to create document');
    return body.document;
}

export async function updateDocument(id: string, patch: Record<string, unknown>) {
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
    });
    const body = await asJson(res, 'Failed to save document');
    return body.document;
}

export async function deleteDocument(id: string) {
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await asJson(res, 'Failed to delete document');
    return true;
}

/** Back from the archive (the owner). */
export async function unarchiveDocument(id: string) {
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}/unarchive`, { method: 'POST' });
    const body = await asJson(res, 'Failed to restore the document');
    return body.document;
}

/**
 * The editor's heartbeat: where this editor is, answered with who else is
 * here. `state: 'left'` ends it.
 */
export async function postPresence(id: string, beat: { clientId: string; state: string; sectionId: string | null; } | { clientId: string; state: string; }) {
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}/presence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(beat),
    });
    return asJson(res, 'Presence failed');
}

/**
 * The composed preview (sanitised by the server) as text: for the canvas with the editing bridge,
 * for a library card's miniature without it (`edit: false`).
 */
export async function fetchPreviewHtml(id: string, { signal, edit = true }: { signal?: AbortSignal; edit?: boolean } = {}) {
    let res: Response;
    try {
        res = await request(previewUrl(id, { edit }), { signal });
    } catch (apiErr) {
        if (!(apiErr instanceof RefusedError)) throw apiErr;
        const err: ApiError = new Error(`HTTP ${apiErr.status}`);
        err.status = apiErr.status;
        throw err;
    }
    return res.text();
}

/** The URL the editor's iframe loads. `edit` asks for the hand-editing bridge. */
export function previewUrl(id: string | number | boolean, { edit = false } = {}) {
    return `${BASE}/${encodeURIComponent(id)}/preview${edit ? '?edit=1' : ''}`;
}

/**
 * A presentation as it WOULD look with unsaved edits: the outline being typed,
 * the look being chosen. The server renders it (the same viewer the saved
 * preview uses) and stores nothing, so the editor can show every change live
 * without minting a version per keystroke.
 */
export async function previewDeckDraft(id: string, draft: { bodyHtml?: string; settings?: Record<string,unknown>; }, { signal }: { signal?: AbortSignal } = {}) {
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft || {}),
        signal,
    });
    if (!res.ok) {
        let body = null;
        try { body = await res.json(); } catch (err) { logger.debug('not JSON', err); }
        const err: ApiError = new Error((body && body.error) || 'Could not render the presentation');
        err.status = res.status;
        err.code = body && body.code;
        throw err;
    }
    return res.text();
}

/**
 * Download the PDF.
 *
 * Fetched rather than linked because the endpoint needs the auth header that
 * authFetch attaches — a bare <a href> would arrive unauthenticated and get a
 * 401 page where the user expected a file. The blob is handed to a synthetic
 * anchor and the object URL revoked straight after, so nothing leaks.
 *
 * Returns { degraded } so the caller can say why the PDF looks plainer than
 * the screen when the pwt-runner container is absent and the server fell back
 * to pdfkit.
 */
export async function downloadPdf(id: string, name: string | undefined, versionId: string | null | undefined, options: RenderOptions = {}) {
    return downloadRendered(id, name, versionId, 'pdf', options);
}

/** A presentation as a real PowerPoint file — the same fetch-then-anchor path as the PDF. */
export async function downloadPptx(id: string, name: string | undefined, versionId: string | null | undefined, options: RenderOptions = {}) {
    return downloadRendered(id, name, versionId, 'pptx', options);
}

/** A page as a Word file, in the organisation's Word style. */
export async function downloadDocx(id: string, name: string | undefined) {
    return downloadRendered(id, name, null, 'docx');
}

/** How a download is drawn: `placeholders` prints a value not filled in yet as [Label], as the viewer shows it. */
export interface RenderOptions { placeholders?: boolean }

/** The rendered file as a Blob (PDF, or a presentation's .pptx). */
export async function fetchRendered(id: string, versionId: string | null | undefined, format: string = 'pdf', options: RenderOptions = {}) {
    const query = new URLSearchParams();
    if (versionId) query.set('versionId', versionId);
    if (options.placeholders) query.set('placeholders', '1');
    const search = query.toString();
    const res = await authFetch(`${BASE}/${encodeURIComponent(id)}/${format}${search ? `?${search}` : ''}`);
    if (!res.ok) {
        let body = null;
        try { body = await res.json(); } catch (err) { logger.debug('the error body may be bytes', err); }
        const err: ApiError = new Error((body && body.error) || (format === 'pptx' ? 'Failed to build the presentation' : format === 'docx' ? 'Failed to build the Word file' : 'Failed to render the PDF'));
        err.status = res.status;
        err.code = body && body.code;
        throw err;
    }
    return { blob: await res.blob(), degraded: res.headers.get('X-Document-Degraded') === '1' };
}

async function downloadRendered(id: string, name: string | undefined, versionId: string | null | undefined, format: string, options: RenderOptions = {}) {
    const { blob, degraded } = await fetchRendered(id, versionId, format, options);
    const url = URL.createObjectURL(blob);
    try {
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(name || 'document').replace(/[^\w\s.-]/g, '').trim() || 'document'}.${format}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
    } finally {
        // Give the click a tick to start before the URL stops resolving.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return { degraded };
}

// ── House style ──────────────────────────────────────────────────────

/**
 * The organisation's letterhead. Readable by any signed-in user (the editor
 * needs to know whether one exists); `editable` in the response says whether
 * this user may PUT it, so the form can render read-only instead of offering a
 * Save that will 403.
 */
export async function getHouseStyle() {
    const res = await authFetch(`${BASE}/house-style`);
    return asJson(res, 'Failed to load the house style');
}

/** The resolved deck theme for an (unsaved) style — what the presentation preview draws. */
export async function previewDeckTheme(style: unknown, overrides: unknown = null) {
    const res = await authFetch(`${BASE}/house-style/preview-theme`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style, overrides }),
    });
    const body = await asJson(res, 'Failed to preview the presentation style');
    return body.theme;
}

export async function saveHouseStyle(style: unknown) {
    const res = await authFetch(`${BASE}/house-style`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(style),
    });
    const body = await asJson(res, 'Failed to save the house style');
    return body.style;
}

/**
 * Read a File into a data: URL.
 *
 * The logo has to travel as BYTES, not as a URL: the composer strips every
 * remote url() because the PDF renders in a real Chromium on the server, where
 * a fetch is an SSRF primitive and a privacy leak.
 */
export function fileToDataUrl(file: File) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Could not read that file.'));
        reader.readAsDataURL(file);
    });
}

export async function documentRequest(path: string, data?: unknown, method?: string) {
    const res = await authFetch(`${BASE}${path}`, {
        method: method || (data === undefined ? 'GET' : 'POST'),
        ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    });
    return asJson(res, 'Document request failed');
}

/** A .pptx → the template look the deck engine can reuse (stored under deck.template on save). */
export async function uploadDeckTemplate(dataUrl: unknown, name: string = '') {
    const res = await authFetch(`${BASE}/house-style/deck-template`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl, name }),
    });
    const body = await asJson(res, 'Failed to read the template deck');
    return body.template;
}
