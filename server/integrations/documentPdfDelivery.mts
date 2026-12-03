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
 *
 * A document whose content did not change since its latest PDF (the same fingerprint) is not rendered again: the
 * answer is that PDF's card, with no new name and no new version, so a question never makes a file. The result
 * carries checkable facts (./pdfPageFacts.mts): the check as one line and the headings on each page, read from the
 * PDF's own text; the card keeps them (`officeOf.facts`) for the files list of later turns.
 *
 * A document without `basedOn` in a chat that holds the person's files: the file it was made from is recognised by
 * its facts (./documentSourceGuess.mts) and stored in the document's settings as an explicit `basedOn` is (its own
 * branding then, unless the house style was decided), so the check and the original in the panel follow.
 */
import { createRequire } from 'node:module';
import { isOwnKey, latestFiles, type ChatFile } from '../core/documents/chatFiles.mts';
import { cardCheck, checkFacts, modelCheck, withoutRepeatedLines, type FactsCheckResult } from '../core/documents/factsCheck.mts';
import { latestVersionOf, officeFilesOf } from '../core/documents/officeFileRef.mts';
import { recogniseBasedOn } from './documentSourceGuess.mts';
import { checkLine, factsLine, pageHeadings, pageLines } from './pdfPageFacts.mts';
import { designHeaderPresence, headerFactsOf, readSourcePages } from './pdfHeaderFacts.mts';
import { cellText, type PdfPage } from '../core/documents/pdfPage.mts';
import { deliveryName, languageOfText } from './pdfDeliveryName.mts';
import { filesOfTurn, readOwnFile, rememberVersion, sha256, type OfficeStorage, type OfficeTurnFiles } from '../core/documents/officeFileVersions.mts';
import { layoutWarnings, probeLayout, rawLayoutOf, type PdfFacts, type ProbePage, type RawLayout } from '../core/documents/render/layoutLint.mts';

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
    /** The PDF's own pages: their lines with sizes (headings, the text the facts are checked on). */
    pages(pdf: Buffer): Promise<PdfPage[]>;
    /** The lines per page of a source PDF (its repeated header), or null for another kind of file. */
    sourcePages(basedOn: BasedOn, userId: string): Promise<string[][] | null>;
    /** The person's language ("nl", "en"): their account's, else the language of the document's text. */
    language(userId: string, text: string): Promise<string>;
    /** Per page whether the made PDF shows its own repeating header (true/false), null where it cannot say; null when unknown. */
    headerPresence?(doc: PdfDocument, pageTexts: string[][], layout: RawLayout | null): Array<boolean | null> | null;
    /** The chat file a document's text was made from, when the call did not say (null: none is clear). */
    recognise(docText: string, ctx: PdfDeliveryCtx): Promise<BasedOn | null>;
    /** Store a document's settings (its recognised `basedOn`). */
    saveSettings(doc: PdfDocument, settings: Record<string, unknown>, userId: string): Promise<unknown>;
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

/** The made PDF's own text, page after page; the document's text when the PDF gave none. */
function madeText(pageTexts: readonly string[][], doc: PdfDocument, deps: PdfDeliveryDeps): string {
    const text = pageTexts.map((lines) => lines.join('\n')).join('\n\n');
    return text.trim() ? text : deps.documentText(doc);
}

async function checkAgainst(basedOn: BasedOn | null, rebuilt: string, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps): Promise<FactsCheckResult | 'unreadable' | null> {
    if (!basedOn) return null;
    const source = await deps.sourceText(basedOn, ctx.userId).catch(() => null);
    if (source === null) return 'unreadable';
    return checkFacts(source, rebuilt, { maxChars: deps.limits().maxFactChars });
}

/** What the model is told to do next; `canLook` is false when this turn offers no page pictures. */
function nextStep(name: string, made: Pick<Made, 'pages' | 'check' | 'warnings'>, left: number, canLook: boolean): string {
    const { pages, check, warnings } = made;
    const shown = `The chat shows "${name}" (${pages} page${pages === 1 ? '' : 's'}) as a card that pages through the PDF, with Open and Download: write no link and do not send the person to Documents.`;
    const fix = (check && !check.ok) || warnings.length
        ? ' Put right what the check and layoutWarnings list (copy values verbatim from the original) with document_edit, then call document_download again: the card is replaced.'
        : '';
    if (left <= 0) return `${shown} That was the last PDF of this document in this turn: deliver it, and name what is still off.`;
    const look = canLook
        ? ' Look at it once (view_file_pages on this file), fix overflow, picture size or a nearly empty last page with document_edit, and download again if needed.'
        : ' Say nothing about checking its look.';
    return `${shown}${fix}${fix ? '' : look} After that, say in a few lines what improved and what was kept; say where things are only from "pages".`;
}

/** What the render came to: the PDF, its pages, the layout warnings and the check against the original. */
interface Made {
    buffer: Buffer;
    pages: number;
    warnings: string[];
    basedOn: BasedOn | null;
    check: FactsCheckResult | null;
    unreadable: boolean;
    /** Per page: header yes/no, its headings or the words it starts with. */
    pageFacts: string[];
    /** The source repeats its header on every page and this PDF does not, or null. */
    headerFact: string | null;
}

async function renderAndCheck(doc: PdfDocument, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps): Promise<Made | { error: string }> {
    let rendered: { buffer: Buffer; inspected?: unknown };
    try {
        rendered = await deps.render(doc, ctx.orgId ?? null, probeLayout);
    } catch (err) {
        return { error: err instanceof Error ? err.message : 'The PDF could not be made.' };
    }
    const pdf = await deps.pdfFacts(rendered.buffer).catch(() => null);
    const read = await deps.pages(rendered.buffer).catch(() => [] as PdfPage[]);
    const pageTexts = read.map((page) => page.lines.map((line) => line.text));
    const basedOn = basedOnOf(doc.settings);
    const checked = await checkAgainst(basedOn, madeText(read.map((page) => page.lines.map(cellText)), doc, deps), ctx, deps);
    const source = basedOn ? await deps.sourcePages(basedOn, ctx.userId).catch(() => null) : null;
    const layout = rawLayoutOf(rendered.inspected);
    const { header, fact } = headerFactsOf(source, deps.headerPresence ? (texts) => deps.headerPresence?.(doc, texts, layout) ?? null : null, pageTexts);
    return {
        buffer: rendered.buffer, pages: pdf?.pages ?? 0, warnings: layoutWarnings(layout, pdf),
        basedOn, check: checked === 'unreadable' ? null : checked, unreadable: checked === 'unreadable',
        pageFacts: pageLines(pageTexts, pageHeadings(read), header), headerFact: fact,
    };
}

interface Stored { name: string; storageKey: string; url: string; version: number; builtVersion?: string }

/** The check of a made PDF as one line, or null without an original. */
function lineOf(made: Made): string | null {
    if (!made.basedOn) return null;
    if (made.check) return checkLine(made.check, made.basedOn.name);
    return made.unreadable ? `check: ${made.basedOn.name} could not be read again, so the facts were not checked` : null;
}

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
            ...(stored.builtVersion ? { built: { documentId: doc.id, fingerprint: stored.builtVersion } } : {}),
            ...(factsOf(made) ? { facts: factsOf(made) } : {}),
        },
    };
}

const factsOf = (made: Made): string => factsLine(lineOf(made), made.pageFacts, made.headerFact);

/** The check and the facts per page as the model reads them. */
function modelFactsOf(made: Made): Result {
    const headings = { ...(made.headerFact ? { header: made.headerFact } : {}), ...(made.pageFacts.length ? { pages: made.pageFacts } : {}) };
    if (!made.basedOn) return headings;
    if (made.check) return { check: { ...modelCheck(made.check, made.basedOn.name), summary: lineOf(made) }, ...headings };
    return made.unreadable ? { check: { ok: false, summary: lineOf(made) }, ...headings } : headings;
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

/** The latest PDF of the chat made from this document while it had this content, when it is its name's latest version. */
function deliveredBefore(ctx: PdfDeliveryCtx, documentId: string, fingerprint: string): ChatFile | null {
    const known = filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId);
    const latest = latestFiles(known);
    for (let i = latest.length - 1; i >= 0; i -= 1) {
        const f = latest[i] as ChatFile;
        if (f.built?.documentId === documentId && f.built.fingerprint === fingerprint && isOwnKey(f.storageKey, ctx.userId)) return f;
    }
    return null;
}

/** The card of a PDF made before, as the chat shows it again. */
function cardAgain(f: ChatFile, doc: PdfDocument, storage: PdfDeliveryStorage): Result {
    const key = f.storageKey as string;
    return {
        kind: 'pdf', name: f.name, mimeType: PDF_MIME, url: storage.buildProxyUrl(key), ...(f.pages ? { pages: f.pages } : {}),
        documentId: doc.id, builtVersion: f.built?.fingerprint, source: 'document_download',
        officeOf: {
            name: f.name, version: f.version ?? 1, storageKey: key, format: 'pdf', ...(f.packageHash ? { packageHash: f.packageHash } : {}),
            ...(f.derivedFrom ? { derivedFrom: f.derivedFrom } : {}), built: f.built, ...(f.facts ? { facts: f.facts } : {}),
        },
    };
}

/** The answer when nothing in the document changed since its latest PDF: that PDF, no new file or version. */
function unchanged(f: ChatFile, doc: PdfDocument, ctx: PdfDeliveryCtx, storage: PdfDeliveryStorage): Result {
    const madeNow = (ctx.officeFiles?.versions ?? []).includes(f);
    const name = `"${f.name}" (version ${f.version ?? 1})`;
    return {
        success: true, unchanged: true, pdf: { name: f.name, version: f.version ?? 1 }, ...(f.facts ? { facts: f.facts } : {}),
        ...(madeNow ? {} : { file: cardAgain(f, doc, storage) }),
        message: `Nothing in the document changed since ${name} was made, so no new PDF was made: point the person to its card. Answer questions about it from its facts.`,
    };
}

/** The document with the file it was made from recognised and stored, when it names none; null when none is clear. */
async function withRecognisedSource(doc: PdfDocument, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps): Promise<PdfDocument | null> {
    if (basedOnOf(doc.settings)) return null;
    const basedOn = await deps.recognise(deps.documentText(doc), ctx).catch(() => null);
    if (!basedOn) return null;
    const before = doc.settings ?? {};
    const settings = { ...before, ...(before.houseStyle === undefined ? { houseStyle: false } : {}), basedOn };
    await deps.saveSettings(doc, settings, ctx.userId);
    return { ...doc, settings };
}

/** The document as delivered (its source recognised when it named none), its fingerprint, and its PDF when unchanged. */
async function startOf(given: PdfDocument, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps) {
    const recognised = await withRecognisedSource(given, ctx, deps).catch(() => null);
    const doc = recognised ?? given;
    const builtVersion = await deps.fingerprint(doc).catch(() => undefined);
    return { doc, recognised: recognised !== null, builtVersion, before: builtVersion ? deliveredBefore(ctx, doc.id, builtVersion) : null };
}

/**
 * The PDF's name: for a document made from a file, that file's name with a short suffix in the person's language
 * ("Offerte-groepenkast (nieuwe opmaak).pdf"), the same at every delivery so they are versions 1, 2, 3 of one file;
 * otherwise the name asked for, else the document's.
 */
async function nameOf(doc: PdfDocument, basedOn: BasedOn | null, args: { fileName?: unknown }, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps): Promise<string> {
    if (!basedOn) return deps.fileName(args.fileName || doc.name, 'document');
    const language = await deps.language(ctx.userId, deps.documentText(doc)).catch(() => 'en');
    return deps.fileName(deliveryName(basedOn.name, language), 'document');
}

/** Hand a designed document (or a page) over as a PDF card. Never throws. */
export async function deliverDocumentPdf(given: PdfDocument, args: { fileName?: unknown }, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps = defaultPdfDeliveryDeps()): Promise<Result> {
    if (given.docType === 'spreadsheet') return { error: 'A spreadsheet downloads as xlsx or csv, not as a PDF.' };
    if (!deps.storage.isAvailable()) return { error: 'File storage is not available on this server, so the PDF cannot be kept. Ask an administrator to configure storage.' };
    const { doc, recognised, builtVersion, before } = await startOf(given, ctx, deps);
    if (before) return unchanged(before, doc, ctx, deps.storage);
    const taken = takeRender(ctx, doc.id, deps.limits().maxRenders);
    if ('error' in taken) return taken;
    const made = await renderAndCheck(doc, ctx, deps);
    if ('error' in made) return made;

    const name = await nameOf(doc, made.basedOn, args, ctx, deps);
    const storageKey = deps.storage.buildKey(ctx.userId, 'documents', `${deps.stamp()}_${name}`);
    await deps.storage.uploadFile(storageKey, made.buffer, PDF_MIME);
    const version = versionFor(ctx, name);
    const known = filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId);
    const file = cardOf(made, doc, { name, storageKey, url: deps.storage.buildProxyUrl(storageKey), version, ...(builtVersion ? { builtVersion } : {}) });
    rememberVersion(ctx.officeFiles, file, known, ctx.userId);
    const source = recognised && made.basedOn ? { basedOn: `based on ${made.basedOn.name} (recognised from its content)` } : {};
    return {
        success: true,
        pdf: { name, pages: made.pages, size: made.buffer.length, version },
        ...source,
        ...modelFactsOf(made),
        ...(made.warnings.length ? { layoutWarnings: made.warnings } : {}),
        file,
        message: nextStep(name, made, taken.left, ctx.officeFiles?.pagesViewable?.() !== false),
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
        const { cellText: cells } = nodeRequire('../core/documents/pdfPage.mts') as typeof import('../core/documents/pdfPage.mts');
        return withoutRepeatedLines((await readPdf(bytes)).map((page) => page.lines.map(cells)));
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
        recognise: (docText, ctx) => recogniseBasedOn(docText, ctx, { readText: (file, userId) => readSourceText({ name: file.name, storageKey: file.storageKey }, userId) }),
        saveSettings: (doc, settings, userId) => (nodeRequire('../stores/documentStore.js') as { updateDocument(id: string, actor: string, u: Record<string, unknown>): Promise<unknown> })
            .updateDocument(doc.id, userId, { settings, source: 'ai' }),
        pages: async (pdf) => (nodeRequire('../core/documents/pdfPage.mts') as typeof import('../core/documents/pdfPage.mts')).readPdf(pdf),
        sourcePages: readSourcePages,
        language: async (userId, text) => {
            const user = await (nodeRequire('../stores/userStore.js') as { getUser(id: string): Promise<{ preferredLocale?: string | null } | null> }).getUser(userId).catch(() => null);
            return user?.preferredLocale ? user.preferredLocale.slice(0, 2).toLowerCase() : languageOfText(text);
        },
        headerPresence: designHeaderPresence,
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
