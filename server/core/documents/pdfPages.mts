/**
 * office_edit's page operations on a PDF (./officeEdit.mts): a run of them is applied in order on ONE loaded copy
 * and saved once, so a large PDF is read and written one time however many pages change.
 *
 *   replace_pages {pages, source, fit?}   the pages ([11], ["3-5"], "3-5,7") give way to the source's pages (all of
 *                                         them, or source.pages). One run of pages may become more or fewer pages;
 *                                         pages that are not one run take exactly as many source pages, one for one.
 *   insert_pages {after, source, fit?}    the source's pages after page `after` (0 = at the front)
 *   delete_pages {pages}                  never every page
 *   move_pages {pages, after}             the pages, in their order, after page `after` (0 = to the front)
 *   rotate_pages {pages, degrees}         90, 180 or 270 (or -90) added to each page's rotation
 *
 * Page numbers count in the file as it stands after the earlier operations of the call. `source` is
 * { documentId } (a designed document, rendered at the size of the page it replaces) or { name, version? } (a PDF of
 * the chat), with `pages` for only some of its pages; the caller loads it (`LoadPdfSource`), this module never reads
 * storage. By default a new page takes the size of the page it replaces (insert: of the page before it) and its
 * content is scaled to fit, centred; fit: "source" keeps the source's own size.
 *
 * The rest of the file stays: its metadata, its outline (a bookmark to a replaced page opens the new page), its other
 * pages byte for byte in content. What a page taken out had and the new version has not (links, form fields,
 * accessibility tags) is said in `warnings`; the page itself is left out of the file (./pdfPageTidy.mts).
 *
 * Refusals are PdfPageError (a PdfMetaError, named so): `i` is the operation's number in the whole call and the
 * message starts with "Operation <i> (<op>)"; a loader says why a source cannot be read with a PdfSourceError. A signed or password-protected PDF is refused as pdfMeta.mts refuses it.
 * Caps, from the environment on every call (0 = unlimited):
 *   PDF_EDIT_MAX_PAGES         5000   pages of the PDF being changed, before and after
 *   PDF_EDIT_MAX_COPIED_PAGES  500    pages one call copies in from other files
 * The bytes of the file and of every source stay under OFFICE_EDIT_MAX_FILE_BYTES (read by the caller).
 */
import { createRequire } from 'node:module';
import { envInt } from '../../utils/envNumber.mts';
import { exceeds } from './ooxml/limits.mts';
import { isEncryptedError, openForRewrite, PdfMetaError, type PdfDocument } from './pdfMeta.mts';
import { dropFields, dropUnreachable, lossesOf, retargetOutline } from './pdfPageTidy.mts';

const nodeRequire = createRequire(import.meta.url);
type PdfLib = typeof import('pdf-lib');
const lib = (): PdfLib => nodeRequire('pdf-lib') as PdfLib;
type PDFPage = import('pdf-lib').PDFPage;
type PDFRef = import('pdf-lib').PDFRef;

export const PDF_PAGE_OPERATIONS: ReadonlySet<string> = new Set(['replace_pages', 'insert_pages', 'delete_pages', 'move_pages', 'rotate_pages']);

export const PDF_PAGE_DEFAULTS = Object.freeze({ maxPages: 5000, maxCopiedPages: 500 });

export interface PdfPageLimits { maxPages: number; maxCopiedPages: number }

export function pdfPageLimits(): PdfPageLimits {
    return {
        maxPages: envInt('PDF_EDIT_MAX_PAGES', PDF_PAGE_DEFAULTS.maxPages, { min: 0 }),
        maxCopiedPages: envInt('PDF_EDIT_MAX_COPIED_PAGES', PDF_PAGE_DEFAULTS.maxCopiedPages, { min: 0 }),
    };
}

export interface PageSize { width: number; height: number }
/** A source's bytes, how the result names it ('document "Page 11"', '"offer.pdf" version 2') and what its render warned about. */
export interface PdfSource { bytes: Buffer; label: string; warnings?: string[] }
/** The bytes of an operation's `source`; `size` is the page size its pages are to fill (a document is rendered at it). */
export type LoadPdfSource = (source: unknown, size: PageSize, i: number) => Promise<PdfSource>;

/** Why a source cannot be read, as the loader says it (a plain sentence without the operation's name). */
export class PdfSourceError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'PdfSourceError';
    }
}

/** A refused page operation: `i` is its number in the whole call. */
export class PdfPageError extends PdfMetaError {
    readonly i: number;

    constructor(i: number, message: string) {
        super('invalid_argument', message);
        this.i = i;
    }
}

/** Where a page of the working copy came from: a page of the file before the call, or a source. */
export type PageOrigin = { from: number } | { added: 'replace' | 'insert' };
export interface PageOpInput { i: number; op: Record<string, unknown> & { op: string } }
/** What earlier runs of the same call did, so the numbers of `replaced` stay those of the file before the call. */
export interface PageTrack { origins: PageOrigin[]; replacedFrom: number[] }

export interface PageOpsResult {
    bytes: Buffer;
    applied: Array<{ i: number; op: string; summary: string }>;
    warnings: string[];
    after: string[];
    track: PageTrack;
    /** The pages replace_pages took out (numbered as in the file before the call) and those it put in (as in the result). */
    replaced: { before: number[]; after: number[] };
}

interface At { i: number; name: string }

interface State {
    doc: PdfDocument;
    /** The working copy's pages in order (pdf-lib's own list goes stale after removePage). */
    pages: PDFPage[];
    load: LoadPdfSource;
    limits: PdfPageLimits;
    origins: PageOrigin[];
    replacedFrom: Set<number>;
    copied: number;
    links: number;
    widgets: PDFRef[];
    moved: Map<PDFRef, PDFRef>;
    gone: Set<PDFRef>;
    added: boolean;
    applied: PageOpsResult['applied'];
    warnings: string[];
}

const fail = (at: At, text: string): never => {
    throw new PdfPageError(at.i, `Operation ${at.i} (${at.name}): ${text}`);
};

const pageAt = (st: State, index: number): PDFPage => st.pages[index] as PDFPage;

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "page 2", "pages 3-5", "pages 1, 3". */
export function pagesWord(pages: readonly number[]): string {
    if (pages.length === 1) return `page ${pages[0]}`;
    const run = pages.every((p, k) => k === 0 || p === (pages[k - 1] as number) + 1);
    return run ? `pages ${pages[0]}-${pages[pages.length - 1]}` : `pages ${pages.join(', ')}`;
}

function addPart(part: string, count: number, at: At, out: Set<number>, of: string): void {
    const dash = part.indexOf('-', 1);
    const from = Number(dash > 0 ? part.slice(0, dash) : part);
    const to = Number(dash > 0 ? part.slice(dash + 1) : part);
    if (!part || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) fail(at, `"${part}" is not a page or a range of pages such as "3-5".`);
    if (to > count) fail(at, `page ${to} does not exist: ${of} has ${plural(count, 'page')} at this point.`);
    for (let n = from; n <= to; n += 1) out.add(n);
}

/** Page numbers from [11, "3-5"], "3-5,7" or 4: sorted, each once, all inside 1..count. */
export function pageList(raw: unknown, count: number, at: At, of = 'the PDF'): number[] {
    const items = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
    const out = new Set<number>();
    for (const item of items) {
        if (typeof item !== 'number' && typeof item !== 'string') fail(at, 'pages are numbers or ranges such as [11] or ["3-5"].');
        for (const part of String(item).split(',')) addPart(part.trim(), count, at, out, of);
    }
    if (!out.size) fail(at, 'name the pages, as [11] or ["3-5"].');
    return [...out].sort((a, b) => a - b);
}

/** A page's size as it is seen (a page turned a quarter shows its height as its width). */
function seenSize(page: PDFPage): PageSize {
    const { width, height } = page.getMediaBox();
    return page.getRotation().angle % 180 === 0 ? { width, height } : { width: height, height: width };
}

/** Fit a copied page into `size`: scaled to fit, centred; the scale, 1 when it already had that size. */
function fitTo(page: PDFPage, size: PageSize): number {
    const turned = page.getRotation().angle % 180 !== 0;
    const width = turned ? size.height : size.width;
    const height = turned ? size.width : size.height;
    const box = page.getMediaBox();
    if (Math.abs(box.width - width) < 0.5 && Math.abs(box.height - height) < 0.5) return 1;
    const s = Math.min(width / box.width, height / box.height);
    page.scaleContent(s, s);
    page.scaleAnnotations(s, s);
    const x = box.x * s - (width - box.width * s) / 2;
    const y = box.y * s - (height - box.height * s) / 2;
    page.setMediaBox(x, y, width, height);
    page.setCropBox(x, y, width, height);
    for (const name of ['BleedBox', 'TrimBox', 'ArtBox']) page.node.delete(lib().PDFName.of(name));
    return s;
}

async function openSource(bytes: Buffer, at: At): Promise<PdfDocument> {
    try {
        return await lib().PDFDocument.load(bytes, { updateMetadata: false });
    } catch (err) {
        return fail(at, isEncryptedError(err) ? 'the source PDF is protected with a password, so its pages cannot be copied.' : 'the source could not be read as a PDF.');
    }
}

async function loadSource(st: State, source: object, size: PageSize, at: At): Promise<PdfSource> {
    try {
        return await st.load(source, size, at.i);
    } catch (err) {
        return err instanceof PdfSourceError ? fail(at, err.message) : Promise.reject(err);
    }
}

const SOURCE_SHAPE = 'it needs a "source": {documentId} (a designed document) or {name, version?} (a PDF of this chat), with "pages" for only some of its pages.';

/** The source's pages, copied into the working copy (not placed yet), and how the result names the source. */
async function sourcePages(st: State, op: PageOpInput['op'], at: At, size: PageSize): Promise<{ pages: PDFPage[]; label: string }> {
    const source = op.source;
    if (!source || typeof source !== 'object' || Array.isArray(source)) return fail(at, SOURCE_SHAPE);
    const given = await loadSource(st, source, size, at);
    for (const warning of given.warnings ?? []) st.warnings.push(`Operation ${at.i}: ${warning}`);
    const src = await openSource(given.bytes, at);
    const wanted = (source as { pages?: unknown }).pages;
    const count = src.getPageCount();
    const indices = wanted === undefined ? Array.from({ length: count }, (_, k) => k) : pageList(wanted, count, at, 'the source').map((n) => n - 1);
    st.copied += indices.length;
    if (exceeds(st.copied, st.limits.maxCopiedPages)) fail(at, `one edit copies at most ${plural(st.limits.maxCopiedPages, 'page')} from other files; this one would copy ${st.copied}.`);
    return { pages: await st.doc.copyPages(src, indices), label: given.label };
}

/** Take the page at `index` out of the working copy; where it came from. */
function takeOut(st: State, index: number): PageOrigin {
    const page = pageAt(st, index);
    const losses = lossesOf(st.doc, page);
    st.links += losses.links;
    st.widgets.push(...losses.widgets);
    st.gone.add(page.ref);
    st.doc.removePage(index);
    st.pages.splice(index, 1);
    return st.origins.splice(index, 1)[0] as PageOrigin;
}

function putIn(st: State, index: number, page: PDFPage, origin: PageOrigin): void {
    st.doc.insertPage(index, page);
    st.pages.splice(index, 0, page);
    st.origins.splice(index, 0, origin);
    st.added = true;
}

function checkGrowth(st: State, at: At): void {
    const count = st.doc.getPageCount();
    if (exceeds(count, st.limits.maxPages)) fail(at, `the PDF would have ${count} pages; page changes are made on files of at most ${st.limits.maxPages} pages.`);
}

/** The fit an operation asks for: the page it replaces ("page", the default) or the source's own size. */
const keepsSourceSize = (op: PageOpInput['op']): boolean => op.fit === 'source';

/** Scale the new pages into the sizes they take over; a warning when one was made much smaller. */
function fitAll(st: State, pages: readonly PDFPage[], sizes: (k: number) => PageSize, at: At): void {
    const scales = pages.map((page, k) => fitTo(page, sizes(k)));
    const smallest = Math.min(...scales);
    if (smallest < 0.9) {
        const size = sizes(0);
        st.warnings.push(`Operation ${at.i}: the new content was scaled to ${Math.round(smallest * 100)}% to fit the page; for full size make it at ${Math.round(size.width)} × ${Math.round(size.height)} pt.`);
    }
}

async function replacePages(st: State, op: PageOpInput['op'], at: At): Promise<string> {
    const targets = pageList(op.pages, st.doc.getPageCount(), at);
    const sizes = targets.map((n) => seenSize(pageAt(st, n - 1)));
    const { pages, label } = await sourcePages(st, op, at, sizes[0] as PageSize);
    const run = targets.every((p, k) => k === 0 || p === (targets[k - 1] as number) + 1);
    if (!run && pages.length !== targets.length) {
        fail(at, `${pagesWord(targets)} are not one run, so the source must give exactly ${targets.length} pages (it gives ${pages.length}); or replace each run in its own operation.`);
    }
    if (!keepsSourceSize(op)) fitAll(st, pages, (k) => sizes[Math.min(k, sizes.length - 1)] as PageSize, at);
    const olds = targets.map((n) => pageAt(st, n - 1).ref);
    olds.forEach((ref, k) => st.moved.set(ref, (pages[Math.min(k, pages.length - 1)] as PDFPage).ref));
    for (let k = targets.length - 1; k >= 0; k -= 1) {
        const origin = takeOut(st, (targets[k] as number) - 1);
        if ('from' in origin) st.replacedFrom.add(origin.from);
    }
    const first = (targets[0] as number) - 1;
    pages.forEach((page, k) => putIn(st, run ? first + k : (targets[k] as number) - 1, page, { added: 'replace' }));
    checkGrowth(st, at);
    return `Replaced ${pagesWord(targets)} with ${plural(pages.length, 'page')} of ${label}.`;
}

/** A whole number from 0 to `count` for "after". */
function afterOf(raw: unknown, count: number, at: At): number {
    const after = Number(raw);
    if (raw === undefined || raw === null || raw === '' || !Number.isInteger(after) || after < 0 || after > count) {
        fail(at, `"after" is a page number from 0 (the front) to ${count} (the end).`);
    }
    return after;
}

async function insertPages(st: State, op: PageOpInput['op'], at: At): Promise<string> {
    const after = afterOf(op.after, st.doc.getPageCount(), at);
    const size = seenSize(pageAt(st, Math.max(0, after - 1)));
    const { pages, label } = await sourcePages(st, op, at, size);
    if (!keepsSourceSize(op)) fitAll(st, pages, () => size, at);
    pages.forEach((page, k) => putIn(st, after + k, page, { added: 'insert' }));
    checkGrowth(st, at);
    return `Inserted ${plural(pages.length, 'page')} of ${label} ${after === 0 ? 'at the front' : `after page ${after}`}.`;
}

function deletePages(st: State, op: PageOpInput['op'], at: At): string {
    const targets = pageList(op.pages, st.doc.getPageCount(), at);
    if (targets.length >= st.doc.getPageCount()) fail(at, 'these are every page of the PDF; a PDF keeps at least one page.');
    for (let k = targets.length - 1; k >= 0; k -= 1) takeOut(st, (targets[k] as number) - 1);
    return `Deleted ${pagesWord(targets)}.`;
}

function movePages(st: State, op: PageOpInput['op'], at: At): string {
    const count = st.doc.getPageCount();
    const targets = pageList(op.pages, count, at);
    const after = afterOf(op.after, count, at);
    if (targets.includes(after)) fail(at, `"after" is page ${after}, which is one of the pages that move; name a page that stays.`);
    const moving = targets.map((n) => ({ page: pageAt(st, n - 1), origin: st.origins[n - 1] as PageOrigin }));
    for (let k = targets.length - 1; k >= 0; k -= 1) {
        st.doc.removePage((targets[k] as number) - 1);
        st.pages.splice((targets[k] as number) - 1, 1);
        st.origins.splice((targets[k] as number) - 1, 1);
    }
    const at0 = after - targets.filter((n) => n < after).length;
    moving.forEach((m, k) => {
        st.doc.insertPage(at0 + k, m.page);
        st.pages.splice(at0 + k, 0, m.page);
        st.origins.splice(at0 + k, 0, m.origin);
    });
    return `Moved ${pagesWord(targets)} ${after === 0 ? 'to the front' : `after page ${after}`}.`;
}

const TURNS: ReadonlySet<number> = new Set([90, 180, 270, -90, -180, -270]);

function rotatePages(st: State, op: PageOpInput['op'], at: At): string {
    const targets = pageList(op.pages, st.doc.getPageCount(), at);
    const turn = Number(op.degrees);
    if (!TURNS.has(turn)) fail(at, '"degrees" is 90, 180 or 270 (or -90), clockwise.');
    for (const n of targets) {
        const page = pageAt(st, n - 1);
        page.setRotation(lib().degrees((((page.getRotation().angle + turn) % 360) + 360) % 360));
    }
    return `Turned ${pagesWord(targets)} by ${turn} degrees.`;
}

const RUNNERS: Readonly<Record<string, (st: State, op: PageOpInput['op'], at: At) => string | Promise<string>>> = Object.freeze({
    replace_pages: replacePages, insert_pages: insertPages, delete_pages: deletePages, move_pages: movePages, rotate_pages: rotatePages,
});

/** What the new version could not keep of the pages taken out, as sentences. */
function lossWarnings(st: State): string[] {
    const out: string[] = [];
    const fields = dropFields(st.doc, st.widgets);
    const what = [st.links ? plural(st.links, 'link') : '', fields ? plural(fields, 'form field') : ''].filter(Boolean);
    if (what.length) out.push(`The pages taken out had ${what.join(' and ')}, which the new version does not have.`);
    const outline = retargetOutline(st.doc, st.moved, st.gone);
    if (outline.gone) out.push(`${plural(outline.gone, 'bookmark')} pointed at a deleted page and now lead${outline.gone === 1 ? 's' : ''} nowhere.`);
    if ((st.gone.size || st.added) && st.doc.catalog.has(lib().PDFName.of('StructTreeRoot'))) {
        out.push('The file\'s accessibility tags were not updated for the changed pages.');
    }
    return out;
}

function startState(doc: PdfDocument, load: LoadPdfSource, limits: PdfPageLimits, track?: PageTrack): State {
    const origins = track?.origins.length === doc.getPageCount() ? [...track.origins] : Array.from({ length: doc.getPageCount() }, (_, k) => ({ from: k + 1 }));
    return {
        doc, pages: doc.getPages(), load, limits, origins, replacedFrom: new Set(track?.replacedFrom ?? []), copied: 0, links: 0, widgets: [], moved: new Map(), gone: new Set(),
        added: false, applied: [], warnings: [],
    };
}

/** Apply a run of page operations to a PDF's bytes; refuses with a PdfMetaError (a PdfPageError names its operation). */
export async function applyPdfPageOps(bytes: Buffer, ops: readonly PageOpInput[], load: LoadPdfSource, limits: PdfPageLimits, track?: PageTrack): Promise<PageOpsResult> {
    const doc = await openForRewrite(bytes);
    const before = doc.getPageCount();
    if (exceeds(before, limits.maxPages)) throw new PdfMetaError('invalid_argument', `This PDF has ${before} pages; page changes are made on files of at most ${limits.maxPages} pages.`);
    const st = startState(doc, load, limits, track);
    for (const { i, op } of ops) {
        const runner = Object.hasOwn(RUNNERS, op.op) ? RUNNERS[op.op] : undefined;
        if (!runner) fail({ i, name: op.op }, 'not a page operation.');
        st.applied.push({ i, op: op.op, summary: await (runner as NonNullable<typeof runner>)(st, op, { i, name: op.op }) });
    }
    st.warnings.push(...lossWarnings(st));
    if (st.gone.size) dropUnreachable(doc, st.pages);
    const out = Buffer.from(await doc.save({ useObjectStreams: false }));
    const after = st.origins.flatMap((o, k) => ('added' in o && o.added === 'replace' ? [k + 1] : []));
    return {
        bytes: out, applied: st.applied, warnings: st.warnings,
        after: [`${plural(doc.getPageCount(), 'page')} in all (${before} before).`],
        track: { origins: st.origins, replacedFrom: [...st.replacedFrom] },
        replaced: { before: [...st.replacedFrom].sort((a, b) => a - b), after },
    };
}
