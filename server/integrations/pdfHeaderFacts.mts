/**
 * Whether a PDF made in the chat shows its header on every page (./documentPdfDelivery.mts), for the per-page facts:
 *
 *   headerFactsOf(sourcePages, own, pageTexts)   per page header true/false (null where nothing can be said), and
 *                                                the fact "the source repeats its header on every page; this
 *                                                document shows it on page 1 only" when that is so. `own` is the
 *                                                design's own answer (its repeating header), else the lines the
 *                                                source repeats at the top of every page are looked for
 *   readSourcePages(basedOn, userId)             the lines per page of a kept source PDF
 *   designHeaderPresence(doc, pageTexts, layout) the design's answer (core/documents/render/pageHeader.mts): exact from
 *                                                the render's measured layout, else read from the document's markup;
 *                                                null when the document has no repeating header, and null rather than
 *                                                "missing" on a page where a lifted header's text cannot be read
 */
import { createRequire } from 'node:module';
import { readOwnFile, type OfficeStorage } from '../core/documents/officeFileVersions.mts';
import { headerPresence, pageHeaderInfo } from '../core/documents/render/pageHeader.mts';
import type { RawLayout } from '../core/documents/render/layoutLint.mts';
import type { BasedOn, PdfDocument } from './documentPdfDelivery.mts';
import { headerFact, headerOnPages, repeatedHeader } from './pdfPageFacts.mts';

const nodeRequire = createRequire(import.meta.url);

type Presence = Array<boolean | null>;

export function headerFactsOf(sourcePages: string[][] | null, own: ((pageTexts: string[][]) => Presence | null) | null, pageTexts: string[][]): { header: Presence; fact: string | null } {
    const repeated = sourcePages ? repeatedHeader(sourcePages) : [];
    let given: Presence | null = null;
    try {
        given = own ? own(pageTexts) : null;
    } catch {
        given = null;
    }
    const header = given && given.length === pageTexts.length ? given : headerOnPages(pageTexts, repeated);
    return { header, fact: headerFact(repeated.length > 0, header) };
}

/** The lines per page of a kept source PDF, or null for another kind of file. */
export async function readSourcePages(basedOn: BasedOn, userId: string): Promise<string[][] | null> {
    if (!basedOn.name.toLowerCase().endsWith('.pdf') && !basedOn.storageKey.toLowerCase().endsWith('.pdf')) return null;
    const storage = nodeRequire('../stores/storageStore.js') as OfficeStorage;
    const { officeEditLimits } = nodeRequire('../core/documents/ooxml/limits.mts') as { officeEditLimits(): { maxFileBytes: number } };
    const bytes = await readOwnFile(basedOn.storageKey, userId, storage, officeEditLimits().maxFileBytes);
    const { readPdf } = nodeRequire('../core/documents/pdfPage.mts') as typeof import('../core/documents/pdfPage.mts');
    return (await readPdf(bytes)).map((page) => page.lines.map((line) => line.text));
}

/** Whether each page shows the document's own repeating header; null when the document has none. */
export function designHeaderPresence(doc: PdfDocument, pageTexts: string[][], layout: RawLayout | null = null): Array<boolean | null> | null {
    const css = typeof doc.css === 'string' && doc.css ? `<style>${doc.css}</style>` : '';
    const info = pageHeaderInfo(layout ?? `${css}${doc.bodyHtml ?? ''}`);
    if (!info.repeats) return null;
    const rows = headerPresence(info, pageTexts.map((lines) => lines.join('\n')));
    return pageTexts.map((_, i) => {
        const row = rows.find((r) => r.page === i + 1);
        if (!row || !row.expected) return null;
        // A header the render lifted is drawn on every page by the browser: text that cannot be found there means it
        // could not be read, not that it is missing.
        return row.found === false && layout?.header?.repeats ? null : row.found;
    });
}
