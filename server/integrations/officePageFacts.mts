/**
 * What office_edit tells the model about the pages of a Word document it changed: how many there are now, and, when
 * the last one holds only a little, what stands alone on it. "Make this letter neater" spread a one-page letter
 * over two pages with only the closing and the signature on the second; nothing in the edit's answer said so.
 *
 *   wordPageFacts({ storageKey, userId, bytes, format }, deps?)   the line, or null (not Word, or no picture of it)
 *
 * The pages are read from the file's picture (the converter's PDF, core/documents/preview/previewSource.mts), the
 * same one the panel beside the chat shows a moment later: made once, cached for both. A server without a converter
 * gives no facts. The PDF is read in a document parse worker (core/documents/pagePictures/job.mts).
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface PageFactsInput { storageKey: string; userId: string; bytes: Buffer; format: string }
type Analysed = { totalPages: number; pages: Array<{ page: number; items: Array<{ s: string; eol?: boolean }>; chars: number }> };
export interface PageFactsDeps {
    /** The file as a PDF, or null when none can be made here (now). */
    pdfOf(input: PageFactsInput): Promise<Buffer | null>;
    analyse(pdf: Buffer, pages: number[]): Promise<Analysed>;
}

const WORD_FORMATS: ReadonlySet<string> = new Set(['docx', 'docm']);
/** Characters below which a last page "holds only" its text (a closing and a signature, a line or two). */
const LITTLE = 400;
const QUOTED = 160;

/** The line for `total` pages whose last page reads `lastText`. */
export function pageFactsLine(total: number, lastText: string): string {
    const count = `The document is ${total} page${total === 1 ? '' : 's'} now.`;
    const text = lastText.replace(/\s+/g, ' ').trim();
    if (total < 2 || !text || text.length >= LITTLE) return count;
    const quoted = text.length > QUOTED ? `${text.slice(0, QUOTED - 1)}…` : text;
    return `${count} Page ${total} holds only: "${quoted}". A short letter or memo belongs on one page: unless the person asked for more pages, `
        + 'bring this back onto the page before (less space between paragraphs, smaller margins or a shorter text) in this turn.';
}

/** The text of a page as lines joined with spaces. */
const textOf = (page: Analysed['pages'][number] | undefined): string => (page ? page.items.map((i) => i.s).join(' ') : '');

export async function wordPageFacts(input: PageFactsInput, deps: PageFactsDeps = realDeps()): Promise<string | null> {
    if (!WORD_FORMATS.has(input.format)) return null;
    const pdf = await deps.pdfOf(input);
    if (!pdf) return null;
    const { totalPages } = await deps.analyse(pdf, []);
    if (totalPages < 1) return null;
    if (totalPages === 1) return pageFactsLine(1, '');
    const last = await deps.analyse(pdf, [totalPages]);
    return pageFactsLine(totalPages, textOf(last.pages[0]));
}

function realDeps(): PageFactsDeps {
    const source = nodeRequire('../core/documents/preview/previewSource.mts') as typeof import('../core/documents/preview/previewSource.mts');
    const library = nodeRequire('../core/documents/libraryFileSource.mts') as typeof import('../core/documents/libraryFileSource.mts');
    const limits = nodeRequire('../core/documents/pagePictures/limits.mts') as typeof import('../core/documents/pagePictures/limits.mts');
    return {
        pdfOf: async (input) => {
            if (!source.canRenderOffice()) return null;
            const from = await library.previewSourceOf(input.storageKey, input.userId, async () => input.bytes, (sentence) => new Error(sentence));
            const made = await source.pdfPreviewWithin({ ...from, format: input.format, ownerPrefix: `users/${input.userId}/` }, source.defaultOfficeRenderer(), { waitMs: limits.pagePictureLimits().renderWaitMs });
            return made.status === 'ready' ? made.pdf : null;
        },
        analyse: async (pdf, pages) => {
            const { runPagePicturesJob } = await import('../core/documents/pagePictures/job.mts');
            return await runPagePicturesJob('pages.analyse', pdf, { pages }) as Analysed;
        },
    };
}
