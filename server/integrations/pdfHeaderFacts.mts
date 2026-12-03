/**
 * Whether a PDF made in the chat shows its header on every page (./documentPdfDelivery.mts), for the per-page facts:
 *
 *   headerFactsOf(sourcePages, own, pageTexts)   per page header true/false (null where nothing can be said), and
 *                                                the fact "the source repeats its header on every page; this
 *                                                document shows it on page 1 only" when that is so. `own` is the
 *                                                design's own answer (its repeating header), else the lines the
 *                                                source repeats at the top of every page are looked for
 *   readSourcePages(basedOn, userId)             the lines per page of a kept source PDF
 *   designHeaderPresence(doc, pageTexts)         the design's answer, from core/documents/render/pageHeader.mts when
 *                                                this server has it (null otherwise)
 */
import { createRequire } from 'node:module';
import { readOwnFile, type OfficeStorage } from '../core/documents/officeFileVersions.mts';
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

interface PageHeaderModule {
    pageHeaderInfo(source: unknown): unknown;
    headerPresence(info: unknown, pageTexts: string[]): Array<{ page: number; expected: boolean; found: boolean | null }>;
}

/** Whether each page shows the document's own repeating header, from the design's helper when this server has it. */
export function designHeaderPresence(doc: PdfDocument, pageTexts: string[][]): Array<boolean | null> | null {
    let mod: PageHeaderModule;
    try {
        mod = nodeRequire('../core/documents/render/pageHeader.mts') as PageHeaderModule;
    } catch {
        return null;
    }
    const info = mod.pageHeaderInfo({ bodyHtml: doc.bodyHtml ?? '', css: doc.css ?? '' }) as { repeats?: unknown } | null;
    if (!info || !info.repeats) return null;
    const rows = mod.headerPresence(info, pageTexts.map((lines) => lines.join('\n')));
    return pageTexts.map((_, i) => {
        const row = rows.find((r) => r.page === i + 1);
        return row && row.expected ? row.found : null;
    });
}
