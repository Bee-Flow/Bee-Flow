/**
 * document_download with format "pdf": a designed document (or a page) handed to the person as a real PDF in the
 * chat, never as a link to Documents.
 *
 *   1. The document is rendered as Documents' own "Download as PDF" renders it (renderFilledDocument, Chromium),
 *      with one measurement of the laid-out page before the PDF is made (core/documents/render/layoutLint.mts).
 *   2. The PDF is stored under the caller's own prefix (users/<id>/documents/), as integrations/officeFileDelivery.js
 *      stores a built Word file, and becomes the `file` card the chat shows (usecases/ai/directChat/toolResultEvents.js):
 *      a card that pages through the PDF, with Open (the panel beside the chat) and Download. The card carries
 *      `officeOf`, so the PDF is a file of the conversation (the panel and the page tools find it by name), and
 *      `builtVersion`, so its Download serves this PDF until the Documents copy changes and a fresh render after
 *      (routes/studioDocuments/chatFile.mts). The same name again in the same turn replaces the card.
 *   3. A document made from a file of the chat (`settings.basedOn`, create_document) is checked against that file:
 *      its text is read again from the original bytes (real values) and compared with the document's text
 *      (core/documents/factsCheck.mts). The model reads a compact result; the card carries the detail.
 *
 * Renders are counted per document per turn (DOCUMENT_REVIEW_MAX_RENDERS): past the cap the tool says to deliver
 * what is there and name what is still off, so a review loop always ends.
 */
import { createRequire } from 'node:module';
import type { ChatFile } from '../core/documents/chatFiles.mts';
import { cardCheck, checkFacts, modelCheck, withoutRepeatedLines, type FactsCheckResult } from '../core/documents/factsCheck.mts';
import { latestVersionOf, officeFilesOf } from '../core/documents/officeFileRef.mts';
import { filesOfTurn, readOwnFile, rememberVersion, sha256, type OfficeStorage, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import { layoutWarnings, probeLayout, rawLayoutOf, type PdfFacts, type ProbePage } from '../core/documents/render/layoutLint.mts';

const nodeRequire = createRequire(import.meta.url);

export const PDF_MIME = 'application/pdf';

/** The chat file a document was made from (stored in its settings by create_document). */
export interface BasedOn { name: string; version?: number; storageKey: string; sha256?: string }

export interface PdfDocument {
    id: string;
    userId?: string;
    name?: string;
    docType?: string;
    bodyHtml?: string;
    settings?: Record<string, unknown> | null;
    [key: string]: unknown;
}

export interface PdfDeliveryCtx {
    userId: string;
    orgId?: string | null;
    chatFiles?: ChatFile[] | null;
    officeFiles?: OfficeTurnFiles | null;
    /** PDFs made per document in this turn. */
    renders?: Map<string, number> | null;
}

export interface PdfDeliveryStorage {
    isAvailable(): boolean;
    buildKey(userId: string, folder: string, name: string): string;
    uploadFile(key: string, bytes: Buffer, contentType: string): Promise<unknown>;
    buildProxyUrl(key: string): string;
}

export interface PdfDeliveryDeps {
    render(doc: PdfDocument, orgId: string | null, inspectPage: (page: ProbePage) => Promise<unknown>): Promise<{ buffer: Buffer; inspected?: unknown }>;
    pdfFacts(pdf: Buffer): Promise<PdfFacts | null>;
    /** The text of the original file, read again from its bytes; null when it cannot be read. */
    sourceText(basedOn: BasedOn, userId: string): Promise<string | null>;
    documentText(doc: PdfDocument): string;
    fingerprint(doc: PdfDocument): Promise<string>;
    fileName(raw: unknown, fallback: string): string;
    storage: PdfDeliveryStorage;
    limits(): { maxRenders: number; maxFactChars: number };
    stamp(): string;
}

type Result = Record<string, unknown>;

/** settings.basedOn of a document, when it is well-formed. */
export function basedOnOf(settings: unknown): BasedOn | null {
    const raw = settings && typeof settings === 'object' ? (settings as { basedOn?: unknown }).basedOn : null;
    if (!raw || typeof raw !== 'object') return null;
    const b = raw as Record<string, unknown>;
    if (typeof b.name !== 'string' || !b.name || typeof b.storageKey !== 'string' || !b.storageKey) return null;
    const out: BasedOn = { name: b.name, storageKey: b.storageKey };
    if (typeof b.version === 'number') out.version = b.version;
    if (typeof b.sha256 === 'string') out.sha256 = b.sha256;
    return out;
}

/** Count this render; a message when the document already had its share this turn. */
function takeRender(ctx: PdfDeliveryCtx, documentId: string, max: number): { left: number } | { error: string } {
    const used = ctx.renders?.get(documentId) ?? 0;
    if (max > 0 && used >= max) {
        return { error: `This document was already turned into a PDF ${used} times in this turn, the most for one turn. Deliver what you have: the card shows the last PDF. Tell the person in a line or two what is still off.` };
    }
    ctx.renders?.set(documentId, used + 1);
    return { left: max > 0 ? max - used - 1 : Infinity };
}

async function checkAgainst(basedOn: BasedOn | null, doc: PdfDocument, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps): Promise<FactsCheckResult | 'unreadable' | null> {
    if (!basedOn) return null;
    const source = await deps.sourceText(basedOn, ctx.userId).catch(() => null);
    if (source === null) return 'unreadable';
    return checkFacts(source, deps.documentText(doc), { maxChars: deps.limits().maxFactChars });
}

/** What the model is told to do next. */
function nextStep(name: string, pages: number, left: number, check: FactsCheckResult | null, warnings: string[]): string {
    const shown = `The chat shows "${name}" (${pages} page${pages === 1 ? '' : 's'}) as a card that pages through the PDF, with Open and Download: write no link and do not send the person to Documents.`;
    const fix = (check && !check.ok) || warnings.length
        ? ' Put right what the check and layoutWarnings list (copy values verbatim from the original) with document_edit, then call document_download again: the card is replaced.'
        : '';
    if (left <= 0) return `${shown} That was the last PDF of this document in this turn: deliver it, and name what is still off.`;
    const look = ' Look at it once (view_file_pages on this file), fix overflow, picture size or a nearly empty last page with document_edit, and download again if needed.';
    return `${shown}${fix}${fix ? '' : look} After that, say in a few lines what improved and what was kept.`;
}

/** What the render came to: the PDF, its pages, the layout warnings and the check against the original. */
interface Made {
    buffer: Buffer;
    pages: number;
    warnings: string[];
    basedOn: BasedOn | null;
    check: FactsCheckResult | null;
    unreadable: boolean;
}

async function renderAndCheck(doc: PdfDocument, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps): Promise<Made | { error: string }> {
    let rendered: { buffer: Buffer; inspected?: unknown };
    try {
        rendered = await deps.render(doc, ctx.orgId ?? null, probeLayout);
    } catch (err) {
        return { error: err instanceof Error ? err.message : 'The PDF could not be made.' };
    }
    const pdf = await deps.pdfFacts(rendered.buffer).catch(() => null);
    const basedOn = basedOnOf(doc.settings);
    const checked = await checkAgainst(basedOn, doc, ctx, deps);
    return {
        buffer: rendered.buffer, pages: pdf?.pages ?? 0, warnings: layoutWarnings(rawLayoutOf(rendered.inspected), pdf),
        basedOn, check: checked === 'unreadable' ? null : checked, unreadable: checked === 'unreadable',
    };
}

interface Stored { name: string; storageKey: string; url: string; version: number; builtVersion?: string }

/** The card the chat shows under the reply (kept with the message). */
function cardOf(made: Made, doc: PdfDocument, stored: Stored): Result {
    const { basedOn, check, warnings } = made;
    return {
        kind: 'pdf', name: stored.name, mimeType: PDF_MIME, url: stored.url, size: made.buffer.length, pages: made.pages, documentId: doc.id,
        builtVersion: stored.builtVersion, source: 'document_download',
        ...(basedOn ? { basedOn: { name: basedOn.name } } : {}),
        ...(check && basedOn ? { check: cardCheck(check, basedOn.name) } : {}),
        ...(warnings.length ? { layoutWarnings: warnings } : {}),
        officeOf: {
            name: stored.name, version: stored.version, storageKey: stored.storageKey, format: 'pdf', packageHash: sha256(made.buffer),
            ...(basedOn ? { derivedFrom: { name: basedOn.name, version: basedOn.version ?? 1 } } : {}),
        },
    };
}

/** The check as the model reads it. */
function modelCheckOf(made: Made): Result {
    if (!made.basedOn) return {};
    if (made.check) return { check: modelCheck(made.check, made.basedOn.name) };
    return made.unreadable ? { check: { ok: false, summary: `${made.basedOn.name} could not be read again, so the facts were not checked.` } } : {};
}

/**
 * The version of a PDF the chat delivers: the next after the deliveries of EARLIER turns. A PDF of
 * the same name made earlier in this turn is replaced (its card too, by addGeneratedFile), so the new
 * one takes its number and its place in the turn's files: the panel never shows "Version 2" of a
 * file whose version 1 the person never got.
 */
function versionFor(ctx: PdfDeliveryCtx, name: string): number {
    const wanted = name.toLowerCase();
    const turn = ctx.officeFiles;
    const sameTurn = turn ? turn.versions.filter((v) => v.name.toLowerCase() === wanted) : [];
    if (turn && sameTurn.length) {
        turn.versions = turn.versions.filter((v) => !sameTurn.includes(v));
        return Math.min(...sameTurn.map((v) => (typeof v.version === 'number' ? v.version : 1)));
    }
    const known = filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId);
    return latestVersionOf(officeFilesOf(known, ctx.userId), name) + 1;
}

/** Hand a designed document (or a page) over as a PDF card. Never throws. */
export async function deliverDocumentPdf(doc: PdfDocument, args: { fileName?: unknown }, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps = defaultPdfDeliveryDeps()): Promise<Result> {
    if (doc.docType === 'spreadsheet') return { error: 'A spreadsheet downloads as xlsx or csv, not as a PDF.' };
    if (!deps.storage.isAvailable()) return { error: 'File storage is not available on this server, so the PDF cannot be kept. Ask an administrator to configure storage.' };
    const taken = takeRender(ctx, doc.id, deps.limits().maxRenders);
    if ('error' in taken) return taken;
    const made = await renderAndCheck(doc, ctx, deps);
    if ('error' in made) return made;

    const name = deps.fileName(args.fileName || doc.name, 'document');
    const storageKey = deps.storage.buildKey(ctx.userId, 'documents', `${deps.stamp()}_${name}`);
    await deps.storage.uploadFile(storageKey, made.buffer, PDF_MIME);
    const version = versionFor(ctx, name);
    const known = filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId);
    const builtVersion = await deps.fingerprint(doc).catch(() => undefined);
    const file = cardOf(made, doc, { name, storageKey, url: deps.storage.buildProxyUrl(storageKey), version, ...(builtVersion ? { builtVersion } : {}) });
    rememberVersion(ctx.officeFiles, file, known, ctx.userId);
    return {
        success: true,
        pdf: { name, pages: made.pages, size: made.buffer.length, version },
        ...modelCheckOf(made),
        ...(made.warnings.length ? { layoutWarnings: made.warnings } : {}),
        file,
        message: nextStep(name, made.pages, taken.left, made.check, made.warnings),
    };
}

/** Closing tags after which the plain text needs a break, so table cells and sections do not run together. */
const CELL_ENDS = ['</td>', '</th>', '</dt>', '</dd>'];
const BLOCK_ENDS = ['</section>', '</header>', '</footer>', '</article>', '</address>', '</aside>', '</figcaption>', '</caption>', '</ul>', '</ol>'];

/** The text of a document body, as plain lines (plain string replacement, no regular expression). */
export function bodyText(html: string, toText: (h: string) => string): string {
    let out = html;
    for (const tag of CELL_ENDS) out = out.split(tag).join(` ${tag}`).split(tag.toUpperCase()).join(` ${tag.toUpperCase()}`);
    for (const tag of BLOCK_ENDS) out = out.split(tag).join(`${tag}<br>`).split(tag.toUpperCase()).join(`${tag.toUpperCase()}<br>`);
    return toText(out);
}

/** The text of a kept chat file: a PDF from its lines (a footer on every page once), anything else through the parser. */
async function readSourceText(basedOn: BasedOn, userId: string): Promise<string | null> {
    const storage = nodeRequire('../stores/storageStore.js') as OfficeStorage;
    const { officeEditLimits } = nodeRequire('../core/documents/ooxml/limits.mts') as { officeEditLimits(): { maxFileBytes: number } };
    const bytes = await readOwnFile(basedOn.storageKey, userId, storage, officeEditLimits().maxFileBytes);
    if (basedOn.name.toLowerCase().endsWith('.pdf') || basedOn.storageKey.toLowerCase().endsWith('.pdf')) {
        const { readPdf } = nodeRequire('../core/documents/pdfPage.mts') as typeof import('../core/documents/pdfPage.mts');
        return withoutRepeatedLines((await readPdf(bytes)).map((page) => page.lines.map((line) => line.text)));
    }
    const { parseDocument } = nodeRequire('../core/documents/documentParser.js') as { parseDocument(b: Buffer, mime: string, name: string): Promise<string> };
    const text = await parseDocument(bytes, 'application/octet-stream', basedOn.name);
    return text && !text.startsWith('[Document:') && !text.startsWith('[Presentation:') ? text : null;
}

export function defaultPdfDeliveryDeps(): PdfDeliveryDeps {
    const { envInt } = nodeRequire('../utils/envNumber.mts') as { envInt(name: string, fallback: number, o?: { min?: number }): number };
    return {
        render: async (doc, orgId, inspectPage) => {
            const { renderFilledDocument } = nodeRequire('../core/documents/renderFilledDocument.js') as {
                renderFilledDocument(a: Record<string, unknown>): Promise<{ buffer: Buffer; inspected?: unknown }>;
            };
            return renderFilledDocument({ document: doc, orgId, format: 'pdf', inspectPage });
        },
        pdfFacts: async (pdf) => {
            const { extractTextFromPDFWithStats } = nodeRequire('../core/documents/pdfExtractor.js') as {
                extractTextFromPDFWithStats(b: Buffer): Promise<{ numPages: number; pageCharCounts: number[] }>;
            };
            const stats = await extractTextFromPDFWithStats(pdf);
            return stats.numPages > 0 ? { pages: stats.numPages, pageChars: stats.pageCharCounts } : null;
        },
        sourceText: readSourceText,
        documentText: (doc) => bodyText(String(doc.bodyHtml || ''), (nodeRequire('../utils/htmlSanitizer.js') as { htmlToPlainText(h: string): string }).htmlToPlainText),
        fingerprint: (doc) => (nodeRequire('../core/documents/chatFileVersion.mts') as typeof import('../core/documents/chatFileVersion.mts')).documentFingerprint(doc),
        fileName: (raw, fallback) => (nodeRequire('../core/documents/renderFilledDocument.js') as { documentFileName(r: unknown, f: string, e: string): string }).documentFileName(raw, fallback, 'pdf'),
        storage: nodeRequire('../stores/storageStore.js') as PdfDeliveryStorage,
        limits: () => ({
            maxRenders: envInt('DOCUMENT_REVIEW_MAX_RENDERS', 3, { min: 0 }),
            maxFactChars: envInt('DOCUMENT_FACTS_CHECK_MAX_CHARS', 200_000, { min: 1 }),
        }),
        stamp: () => `${Date.now()}_${(nodeRequire('node:crypto') as typeof import('node:crypto')).randomBytes(3).toString('hex')}`,
    };
}
