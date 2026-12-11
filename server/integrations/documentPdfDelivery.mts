/**
 * document_download with format "pdf": a designed document (or a page) handed to the person as a real PDF in the
 * chat, never as a link to Documents.
 *
 *   1. The document is rendered as Documents' own "Download as PDF" renders it (renderFilledDocument, Chromium),
 *      with one measurement of the laid-out page before the PDF is made (core/documents/render/layoutLint.mts) and the
 *      PDF's own text read after (./pdfDeliveryMade.mts).
 *   2. The PDF is stored under the caller's own prefix (users/<id>/documents/), as integrations/officeFileDelivery.js
 *      stores a built Word file, and becomes the `file` card the chat shows (usecases/ai/directChat/toolResultEvents.js):
 *      a card that pages through the PDF, with Open (the panel beside the chat) and Download. The card carries
 *      `officeOf`, so the PDF is a file of the conversation (the panel and the page tools find it by name), and
 *      `builtVersion`, so its Download serves this PDF until the Documents copy changes and a fresh render after
 *      (routes/studioDocuments/chatFile.mts). The same name again in the same turn replaces the card.
 *   3. A document made from a file of the chat (`settings.basedOn`, create_document) is checked against that file:
 *      its text is read again from the original bytes (real values) and compared with the document's text
 *      (core/documents/factsCheck.mts). The model reads a compact result; the card carries the detail.
 *   4. A remake is compared with the PDF of this document the person already has (core/documents/pdfQuality.mts:
 *      cut-off or crossing content, the page header, facts of the original). When it is worse, it is not delivered:
 *      that PDF stays the delivered one, the document is put back to the revision it was made from, and the result
 *      says so (`delivered: false`, `kept`, `regression`).
 *
 * Renders are counted per document per turn (DOCUMENT_REVIEW_MAX_RENDERS, default 3: one render and two repairs):
 * past the cap no render is made and the result names the version that stands, so a review loop always ends.
 *
 * A document whose content did not change since its latest PDF (the same fingerprint) is not rendered again: the
 * answer is that PDF's card, with no new name and no new version, so a question never makes a file. The result
 * carries checkable facts (./pdfPageFacts.mts): the check as one line and the headings on each page, read from the
 * PDF's own text; the card keeps them (`officeOf.facts`) for the files list of later turns.
 *
 * A document without `basedOn` in a chat that holds the person's files: the file it was made from is recognised by
 * its facts (./documentSourceGuess.mts) and stored in the document's settings as an explicit `basedOn` is (its own
 * branding then, unless the house style was decided), so the check and the original in the panel follow.
 *
 * What the model reads is `key: value` facts (./pdfDeliveryText.mts), never a sentence it could pass on as its answer.
 *
 * An incognito chat stores nothing: the PDF goes to the browser with its bytes and becomes no version of the chat.
 */
import { isOwnKey, latestFiles, type ChatFile } from '../core/documents/chatFiles.mts';
import { isLibraryFileKey } from '../core/documents/libraryFileSource.mts';
import { latestVersionOf, officeFilesOf } from '../core/documents/officeFileRef.mts';
import { filesOfTurn, rememberVersion } from '../core/documents/officeFileVersions.mts';
import { regressionOf, type Regression } from '../core/documents/pdfQuality.mts';
import { deliveryName } from './pdfDeliveryName.mts';
import { steered } from '../core/tools/toolOutcome.mts';
import { incognitoFileMessage, sendIncognitoFile } from '../core/conversation/incognitoFile.mts';
import { defaultPdfDeliveryDeps } from './pdfDeliveryDeps.mts';
import { cardOf, modelFactsOf, renderAndCheck, type Made } from './pdfDeliveryMade.mts';
import { deliverToLibrary, libraryTargetOf } from './pdfDeliveryLibrary.mts';
import { deliveredMessage, keptMessage, limitMessage } from './pdfDeliveryText.mts';
import { basedOnOf, PDF_MIME, type BasedOn, type PdfDeliveryCtx, type PdfDeliveryDeps, type PdfDeliveryStorage, type PdfDocument } from './pdfDeliveryTypes.mts';

export { basedOnOf, PDF_MIME } from './pdfDeliveryTypes.mts';
export type { BasedOn, PdfDeliveryCtx, PdfDeliveryDeps, PdfDeliveryStorage, PdfDocument } from './pdfDeliveryTypes.mts';
export { bodyText, defaultPdfDeliveryDeps } from './pdfDeliveryDeps.mts';

type Result = Record<string, unknown>;

/** Count this render; null when the document already had its share this turn. */
function takeRender(ctx: PdfDeliveryCtx, documentId: string, max: number): { left: number } | { used: number } {
    const used = ctx.renders?.get(documentId) ?? 0;
    if (max > 0 && used >= max) return { used };
    ctx.renders?.set(documentId, used + 1);
    return { left: max > 0 ? max - used - 1 : Infinity };
}

/** The latest PDF of the chat made from this document, whatever its content was then (the version the person has). */
function deliveredOf(ctx: PdfDeliveryCtx, documentId: string): ChatFile | null {
    const latest = latestFiles(filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId));
    for (let i = latest.length - 1; i >= 0; i -= 1) {
        const f = latest[i] as ChatFile;
        if (f.built?.documentId === documentId && isOwnKey(f.storageKey, ctx.userId)) return f;
    }
    return null;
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
            ...(f.quality ? { quality: f.quality } : {}),
        },
    };
}

/** The answer when nothing in the document changed since its latest PDF: that PDF, no new file or version. */
function unchanged(f: ChatFile, doc: PdfDocument, ctx: PdfDeliveryCtx, storage: PdfDeliveryStorage): Result {
    const madeNow = (ctx.officeFiles?.versions ?? []).includes(f);
    const name = `"${f.name}" (version ${f.version ?? 1})`;
    return {
        success: true, unchanged: true, pdf: { name: f.name, version: f.version ?? 1 }, ...(f.facts ? { facts: f.facts } : {}),
        // A Documents file already has its card in the chat (and no storage address of its own).
        ...(madeNow || isLibraryFileKey(f.storageKey) ? {} : { file: cardAgain(f, doc, storage) }),
        message: `unchanged: nothing in the document changed since ${name} was made; no new PDF made\nnext: point to its card; answer questions about it from its facts`,
    };
}

/** The file of the chat the document holds, when it names none and is no Documents PDF's own; null when none is clear. */
async function recognisedSource(doc: PdfDocument, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps, target: ChatFile | null): Promise<BasedOn | null> {
    if (target || basedOnOf(doc.settings)) return null;
    return deps.recognise(deps.documentText(doc), ctx).catch(() => null);
}

const isPdfName = (name: string): boolean => name.toLowerCase().endsWith('.pdf');

/**
 * A document that named no source (create_document without basedOn) but holds a PDF of the chat was made to change
 * that PDF: its pages go into it with office_edit replace_pages, as its next version (core/documents/pdfChangePath.mts).
 * A separate "(new layout)" PDF next to that version would be two results for one request, so none is made.
 */
function samePdfRefusal(source: BasedOn, documentId: string): Result {
    return steered({
        error: `This document holds "${source.name}", a PDF of this chat: change that file itself. office_edit file "${source.name}" replace_pages {pages:[n], source:{documentId:"${documentId}"}} `
            + `puts this document's pages in as its next version; no separate PDF. A separate PDF in a new look only when the person asked for one: create_document {basedOn: "${source.name}"}, then document_download "pdf".`,
    }, 'own_file');
}

/** The document with the file it was made from stored, when it names none and one was recognised; null otherwise. */
async function withRecognisedSource(doc: PdfDocument, basedOn: BasedOn | null, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps): Promise<PdfDocument | null> {
    if (!basedOn) return null;
    const before = doc.settings ?? {};
    const settings = { ...before, ...(before.houseStyle === undefined ? { houseStyle: false } : {}), basedOn };
    await deps.saveSettings(doc, settings, ctx.userId);
    return { ...doc, settings };
}

/** The document as delivered (its source recognised when it named none), its fingerprint, and its PDF when unchanged. */
async function startOf(given: PdfDocument, source: BasedOn | null, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps) {
    const recognised = await withRecognisedSource(given, source, ctx, deps).catch(() => null);
    const doc = recognised ?? given;
    const builtVersion = await deps.fingerprint(doc).catch(() => undefined);
    return { doc, recognised: recognised !== null, builtVersion, before: builtVersion ? deliveredBefore(ctx, doc.id, builtVersion) : null };
}

/**
 * The PDF's name: for a document made from a file, that file's name with a short suffix in the person's language
 * ("Offerte-groepenkast (nieuwe opmaak).pdf"), the same at every delivery so they are versions 1, 2, 3 of one file;
 * otherwise the name asked for, else the document's.
 */
function nameOf(doc: PdfDocument, basedOn: BasedOn | null, args: { fileName?: unknown }, language: string, deps: PdfDeliveryDeps): string {
    if (!basedOn) return deps.fileName(args.fileName || doc.name, 'document');
    return deps.fileName(deliveryName(basedOn.name, language), 'document');
}

/** No render left for this document in this turn: the version the person has stands. */
function limitReached(used: number, doc: PdfDocument, ctx: PdfDeliveryCtx, language: string): Result {
    const delivered = deliveredOf(ctx, doc.id);
    const kept = delivered ? { name: delivered.name, version: delivered.version ?? 1 } : null;
    return {
        success: true, delivered: false, renderLimit: { used, max: used }, ...(kept ? { kept } : {}), ...(delivered?.facts ? { facts: delivered.facts } : {}),
        message: limitMessage(used, kept, language),
    };
}

/** One render and what goes with it: the document, the turn, the deps, the renders left and the person's language. */
interface Turn { doc: PdfDocument; ctx: PdfDeliveryCtx; deps: PdfDeliveryDeps; left: number; language: string }

/** This render is worse than the PDF the person has: that one stays, the document goes back to its revision. */
async function keepDelivered(before: ChatFile, made: Made, regression: Regression, { doc, ctx, deps, left, language }: Turn): Promise<Result> {
    const versionId = before.built?.versionId;
    const restored = versionId && deps.restore ? await deps.restore(doc, versionId, ctx.userId).catch(() => false) : false;
    const madeNow = (ctx.officeFiles?.versions ?? []).includes(before);
    const kept = { name: before.name, version: before.version ?? 1 };
    return {
        success: true, delivered: false, kept, regression: regression.facts, documentRestored: restored,
        ...(made.warnings.length ? { layoutWarnings: made.warnings } : {}),
        ...(madeNow ? {} : { file: cardAgain(before, doc, deps.storage) }),
        message: keptMessage({ ...kept, regression: regression.facts, restored, left, language }),
    };
}

/** How many things the check against the original and the layout check ask to put right. */
const problemsOf = (made: Made): number => made.warnings.length + (made.check && !made.check.ok ? 1 : 0);

/** The PDF as the next version of the Documents file it was made into (./pdfDeliveryLibrary.mts). Never throws. */
function libraryDelivery(made: Made, turn: Turn, target: ChatFile, builtVersion: string | undefined): Promise<Result> {
    const { doc, ctx, deps, left, language } = turn;
    return deliverToLibrary(made, { doc, ctx, deps, target, left, language, ...(builtVersion ? { builtVersion } : {}), problems: problemsOf(made) })
        .catch((err: unknown) => ({ error: err instanceof Error ? err.message : 'The PDF could not be stored as the next version of its file.' }));
}

/** Store the PDF as the next version of its name, its card in the turn, and the result the model reads. */
async function deliver(made: Made, turn: Turn, more: { args: { fileName?: unknown }; builtVersion?: string; recognised: boolean; regression: Regression | null; target: ChatFile | null }): Promise<Result> {
    if (more.target) return libraryDelivery(made, turn, more.target, more.builtVersion);
    const { doc, ctx, deps, left, language } = turn;
    const name = nameOf(doc, made.basedOn, more.args, language, deps);
    if (ctx.incognito === true) return deliverIncognito(made, doc, ctx, name);
    const storageKey = deps.storage.buildKey(ctx.userId, 'documents', `${deps.stamp()}_${name}`);
    await deps.storage.uploadSealedFile(storageKey, made.buffer, PDF_MIME, { type: 'ud', id: ctx.userId });
    const version = versionFor(ctx, name);
    const known = filesOfTurn(ctx.chatFiles, ctx.officeFiles, ctx.userId);
    const file = cardOf(made, doc, { name, storageKey, url: deps.storage.buildProxyUrl(storageKey), version, ...(more.builtVersion ? { builtVersion: more.builtVersion } : {}) });
    rememberVersion(ctx.officeFiles, file, known, ctx.userId);
    const source = more.recognised && made.basedOn ? { basedOn: `based on ${made.basedOn.name} (recognised from its content)` } : {};
    return {
        success: true,
        pdf: { name, pages: made.pages, size: made.buffer.length, version },
        ...source,
        ...modelFactsOf(made),
        ...(made.warnings.length ? { layoutWarnings: made.warnings } : {}),
        ...(more.regression?.facts.length ? { sinceDelivered: more.regression.facts } : {}),
        file,
        message: deliveredMessage({ name, pages: made.pages, problems: problemsOf(made), left, canLook: ctx.officeFiles?.pagesViewable?.() !== false, language }),
    };
}

/**
 * An incognito chat: the PDF goes to the browser on its card (core/conversation/incognitoFile.mts) and is stored
 * nowhere; it is no version of the chat, and the result carries no card or address.
 */
function deliverIncognito(made: Made, doc: PdfDocument, ctx: PdfDeliveryCtx, name: string): Result {
    const sent = sendIncognitoFile(ctx.send, { kind: 'pdf', name, pages: made.pages, documentId: doc.id, source: 'document_download' }, made.buffer, PDF_MIME);
    return {
        success: sent,
        pdf: { name, pages: made.pages, size: made.buffer.length },
        ...modelFactsOf(made),
        ...(made.warnings.length ? { layoutWarnings: made.warnings } : {}),
        message: incognitoFileMessage('The PDF', name, sent),
    };
}

/** Hand a designed document (or a page) over as a PDF card. Never throws. */
export async function deliverDocumentPdf(given: PdfDocument, args: { fileName?: unknown }, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps = defaultPdfDeliveryDeps()): Promise<Result> {
    if (given.docType === 'spreadsheet') return { error: 'A spreadsheet downloads as xlsx or csv, not as a PDF.' };
    if (ctx.incognito !== true && !deps.storage.isAvailable()) return { error: 'File storage is not available on this server, so the PDF cannot be kept. Ask an administrator to configure storage.' };
    // A Documents PDF of the chat made from this document: the delivery is its next version (./pdfDeliveryLibrary.mts).
    const target = libraryTargetOf(ctx, given.id);
    const source = await recognisedSource(given, ctx, deps, target);
    if (source && isPdfName(source.name)) return samePdfRefusal(source, given.id);
    const { doc, recognised, builtVersion, before } = await startOf(given, source, ctx, deps);
    if (before) return unchanged(before, doc, ctx, deps.storage);
    const language = await deps.language(ctx.userId, deps.documentText(doc)).catch(() => 'en');
    const taken = takeRender(ctx, doc.id, deps.limits().maxRenders);
    if ('used' in taken) return limitReached(taken.used, doc, ctx, language);
    const made = await renderAndCheck(doc, ctx, deps);
    if ('error' in made) return made;
    const turn: Turn = { doc, ctx, deps, left: taken.left, language };
    const delivered = deliveredOf(ctx, doc.id);
    const regression = delivered?.quality ? regressionOf(delivered.quality, made.quality) : null;
    if (delivered && regression?.worse) return keepDelivered(delivered, made, regression, turn);
    return deliver(made, turn, { args, builtVersion, recognised, regression, target });
}
