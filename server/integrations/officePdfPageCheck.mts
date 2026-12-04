/**
 * The check of a new version of a PDF whose pages were replaced (office_edit replace_pages): the text of the replaced
 * pages in the version before is compared with the text of the pages that took their place
 * (core/documents/factsCheck.mts), so the card says what changed on THOSE pages ("Checked against report.pdf
 * (version 1): 1 changed"), never that the rest of a long file is "missing". The other pages are the same pages of
 * the same file and are not read at all.
 *
 *   pdfPageCheck(input, pageText?)   { model, card } for the result and the card, or null when the text cannot be read
 *
 * The facts are the person's own: they go on the card and to the model, as document_download's check does, nowhere
 * else. DOCUMENT_FACTS_CHECK_MAX_CHARS caps the characters compared, as there.
 */
import { createRequire } from 'node:module';
import { cardCheck, checkFacts, modelCheck, type CardFactsCheck, type ModelFactsCheck } from '../core/documents/factsCheck.mts';
import { pagesWord } from '../core/documents/pdfPages.mts';
import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);

/** The text of some pages of a PDF (1-based), page after page. */
export type PageText = (bytes: Buffer, pages: readonly number[]) => Promise<string>;

export interface PdfPageCheckInput {
    name: string;
    /** The version the edit was made from. */
    version: number;
    before: Buffer;
    after: Buffer;
    pages: { before: number[]; after: number[] };
}

/** The real reader: pdf.js, only the pages asked for, table cells apart. */
export const readPageText: PageText = async (bytes, pages) => {
    const { readPdf, cellText } = nodeRequire('../core/documents/pdfPage.mts') as typeof import('../core/documents/pdfPage.mts');
    return (await readPdf(bytes, pages)).map((page) => page.lines.map(cellText).join('\n')).join('\n\n');
};

export async function pdfPageCheck(input: PdfPageCheckInput, pageText: PageText = readPageText): Promise<{ model: ModelFactsCheck; card: CardFactsCheck } | null> {
    if (!input.pages.before.length || !input.pages.after.length) return null;
    try {
        const [old, now] = await Promise.all([pageText(input.before, input.pages.before), pageText(input.after, input.pages.after)]);
        const result = checkFacts(old, now, { maxChars: envInt('DOCUMENT_FACTS_CHECK_MAX_CHARS', 200_000, { min: 1 }) });
        return {
            model: modelCheck(result, `${input.name} version ${input.version}, ${pagesWord(input.pages.before)}`),
            card: cardCheck(result, `${input.name} (version ${input.version})`),
        };
    } catch (err) {
        (nodeRequire('../utils/bestEffort') as { bestEffort: (label: string, e: unknown) => void }).bestEffort('integrations/officePdfPageCheck', err);
        return null;
    }
}
