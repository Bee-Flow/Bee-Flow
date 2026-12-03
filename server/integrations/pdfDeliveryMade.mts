/**
 * One render of a designed document for document_download pdf (./documentPdfDelivery.mts), and what it came to:
 *
 *   renderAndCheck(doc, ctx, deps)   the PDF, its pages, the layout warnings (the measured page,
 *                                    core/documents/render/layoutLint.mts, and the PDF's own text: a page header over
 *                                    the text, an e-mail address cut over two lines, ./render/pdfTextLayout.mts), the
 *                                    check against the original (core/documents/factsCheck.mts), the header per page and
 *                                    the numbers a remake is compared on (core/documents/pdfQuality.mts)
 *   cardOf(made, doc, stored)        the card the chat shows (kept with the message; `officeOf.quality` and
 *                                    `built.versionId` let a later remake be compared and the document be put back)
 *   modelFactsOf(made)               the check and the facts per page as the model reads them
 */
import { cardCheck, checkFacts, modelCheck, type FactsCheckResult } from '../core/documents/factsCheck.mts';
import { cellText, type PdfPage } from '../core/documents/pdfPage.mts';
import { headerShown, type PdfQuality } from '../core/documents/pdfQuality.mts';
import { layoutWarnings, probeLayout, rawLayoutOf, type RawLayout } from '../core/documents/render/layoutLint.mts';
import { bandOverlaps, wrappedAddresses } from '../core/documents/render/pdfTextLayout.mts';
import { sha256 } from '../core/documents/officeFileVersions.mts';
import { headerFactsOf } from './pdfHeaderFacts.mts';
import { checkLine, doubledPages, factsLine, pageHeadings, pageLines } from './pdfPageFacts.mts';
import { basedOnOf, PDF_MIME, type BasedOn, type PdfDeliveryCtx, type PdfDeliveryDeps, type PdfDocument } from './pdfDeliveryTypes.mts';

type Result = Record<string, unknown>;
const MAX_WARNINGS = 8;

/** What the render came to: the PDF, its pages, the layout warnings and the check against the original. */
export interface Made {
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
    quality: PdfQuality;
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

/** The layout warnings of the measured page and of the PDF's own text; how many of them are a header over the text. */
function warningsOf(layout: RawLayout | null, read: PdfPage[], pdf: Awaited<ReturnType<PdfDeliveryDeps['pdfFacts']>>) {
    const band = bandOverlaps(read, layout?.header?.text);
    return { warnings: [...band, ...layoutWarnings(layout, pdf), ...wrappedAddresses(read)].slice(0, MAX_WARNINGS), bandOverlaps: band.length };
}

export async function renderAndCheck(doc: PdfDocument, ctx: PdfDeliveryCtx, deps: PdfDeliveryDeps): Promise<Made | { error: string }> {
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
    const { warnings, bandOverlaps: crossing } = warningsOf(layout, read, pdf);
    const check = checked === 'unreadable' ? null : checked;
    const pages = pdf?.pages ?? 0;
    const twice = doubledPages(pageTexts);
    const quality: PdfQuality = {
        pages, measured: layout !== null,
        cut: layout ? layout.overflow.length + layout.outside.length + layout.clipped.length : 0,
        overlaps: (layout ? layout.overlaps.filter((o) => o.kind === 'overlap').length : 0) + crossing,
        header: headerShown(header), lost: check ? check.missing.length + check.changed.length : null, pictures: layout ? layout.images.length : 0,
        doubled: twice.length,
    };
    return {
        buffer: rendered.buffer, pages, warnings, basedOn, check, unreadable: checked === 'unreadable',
        pageFacts: pageLines(pageTexts, pageHeadings(read), header, twice), headerFact: fact, quality,
    };
}

export interface Stored { name: string; storageKey: string; url: string; version: number; builtVersion?: string }

/** The check of a made PDF as one line, or null without an original. */
export function lineOf(made: Made): string | null {
    if (!made.basedOn) return null;
    if (made.check) return checkLine(made.check, made.basedOn.name);
    return made.unreadable ? `check: ${made.basedOn.name} could not be read again, so the facts were not checked` : null;
}

const factsOf = (made: Made): string => factsLine(lineOf(made), made.pageFacts, made.headerFact);

/** The card the chat shows under the reply (kept with the message). */
export function cardOf(made: Made, doc: PdfDocument, stored: Stored): Result {
    const { basedOn, check, warnings } = made;
    const built = stored.builtVersion ? { documentId: doc.id, fingerprint: stored.builtVersion, ...(typeof doc.versionId === 'string' && doc.versionId ? { versionId: doc.versionId } : {}) } : null;
    return {
        kind: 'pdf', name: stored.name, mimeType: PDF_MIME, url: stored.url, size: made.buffer.length, pages: made.pages, documentId: doc.id,
        builtVersion: stored.builtVersion, source: 'document_download',
        ...(basedOn ? { basedOn: { name: basedOn.name } } : {}),
        ...(check && basedOn ? { check: cardCheck(check, basedOn.name) } : {}),
        ...(warnings.length ? { layoutWarnings: warnings } : {}),
        officeOf: {
            name: stored.name, version: stored.version, storageKey: stored.storageKey, format: 'pdf', packageHash: sha256(made.buffer),
            ...(basedOn ? { derivedFrom: { name: basedOn.name, version: basedOn.version ?? 1 } } : {}),
            ...(built ? { built } : {}),
            ...(factsOf(made) ? { facts: factsOf(made) } : {}),
            quality: made.quality,
        },
    };
}

/** The check and the facts per page as the model reads them. */
export function modelFactsOf(made: Made): Result {
    const headings = { ...(made.headerFact ? { header: made.headerFact } : {}), ...(made.pageFacts.length ? { pages: made.pageFacts } : {}) };
    if (!made.basedOn) return headings;
    if (made.check) return { check: { ...modelCheck(made.check, made.basedOn.name), summary: lineOf(made) }, ...headings };
    return made.unreadable ? { check: { ok: false, summary: lineOf(made) }, ...headings } : headings;
}
