/**
 * Which tokens the stored text of a PDF holds per page: the values the Privacy Shield replaced
 * on that page when the file was read. A page picture must cover each of them; one that cannot
 * be found in the page's text layer keeps the page from being shown (./mask.mts).
 *
 *   tokensIn(text)                     the tokens ("[person_1]", "[iban_2]") in a text, plain scan
 *   expectedTokensFor(file, totalPages, load)
 *       page → tokens, from the text kept for the upload (`[Page N]` marks, ../pageMarks.mts);
 *       null when there is no kept text, it has no page marks, or its page count differs from the
 *       PDF's (then the pages cannot be matched and only the search of known values applies).
 */
import type { ChatFile } from '../chatFiles.mts';
import { pagesOf } from '../pageMarks.mts';

const isTokenChar = (ch: string): boolean => (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '_';

/** "[word_12]": lower-case letters, digits and underscores, ending in "_" and a number. */
function isTokenBody(body: string): boolean {
    if (body.length < 3 || body.length > 64) return false;
    for (const ch of body) if (!isTokenChar(ch)) return false;
    const underscore = body.lastIndexOf('_');
    if (underscore <= 0 || underscore === body.length - 1) return false;
    for (const ch of body.slice(underscore + 1)) if (ch < '0' || ch > '9') return false;
    return true;
}

/** The distinct tokens in a text. */
export function tokensIn(text: string): string[] {
    const found = new Set<string>();
    let at = text.indexOf('[');
    while (at >= 0) {
        const close = text.indexOf(']', at + 1);
        if (close < 0) break;
        const body = text.slice(at + 1, close);
        if (isTokenBody(body)) found.add(`[${body}]`);
        at = text.indexOf('[', at + 1);
    }
    return [...found];
}

/** The tokens per page of a file's kept text, or null when its pages cannot be matched to the PDF. */
export async function expectedTokensFor(
    file: Pick<ChatFile, 'extractionKey' | 'text'> | null | undefined,
    totalPages: number,
    load: (key: string) => Promise<string | null>,
): Promise<((page: number) => string[]) | null> {
    if (!file) return null;
    let text: string | null = null;
    if (file.extractionKey) {
        try { text = await load(file.extractionKey); } catch { text = null; }
    }
    if (typeof text !== 'string') text = typeof file.text === 'string' ? file.text : null;
    if (!text) return null;
    const { pages, numbered } = pagesOf(text);
    if (!numbered || pages.length !== totalPages) return null;
    const byPage = new Map<number, string[]>();
    for (const p of pages) byPage.set(p.page, tokensIn(p.text));
    return (page: number) => byPage.get(page) ?? [];
}
