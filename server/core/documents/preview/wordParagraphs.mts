/**
 * The text of the Word paragraphs a new version changed, for the file panel beside the chat: the
 * panel shows the converter's PDF of the document, which has no paragraph ids, so it finds each
 * changed paragraph on the pages by its text and outlines it for a moment.
 *
 *   wordParagraphsOf(bytes, refs, runJob)   → { selectable: false, pages: [], paragraphs: [{ ref, text }] }
 *
 * Only paragraph refs ("p:<id>") are looked up, through the 'docx.quotes' job (its ref check and
 * texts); a ref the version does not have is left out. Table refs ("t2") have no text of their own
 * here and are not outlined.
 */
import type { RunHitMapJob } from './previewSource.mts';

/** Paragraphs looked up per request, and the characters of each kept for finding it on the page. */
export const WORD_PARAGRAPHS_MAX = 50;
const TEXT_CLIP = 2000;

export interface WordParagraphs {
    selectable: false;
    pages: [];
    paragraphs: Array<{ ref: string; text: string }>;
}

/** "p:a,p:b" (as the query carries them) → the distinct paragraph refs, at most WORD_PARAGRAPHS_MAX. */
export function paragraphRefsOf(raw: string | undefined): string[] {
    if (!raw) return [];
    const refs = raw.split(',').map((r) => r.trim()).filter((r) => r.startsWith('p:') && r.length > 2);
    return [...new Set(refs)].slice(0, WORD_PARAGRAPHS_MAX);
}

export async function wordParagraphsOf(bytes: Buffer, refs: readonly string[], runJob: RunHitMapJob): Promise<WordParagraphs> {
    if (!refs.length) return { selectable: false, pages: [], paragraphs: [] };
    const { result } = await runJob({ handler: 'docx.quotes', buffer: bytes, args: { quotes: [], refs, textClip: TEXT_CLIP } });
    const r = (result && typeof result === 'object' ? result : {}) as { known?: unknown; texts?: unknown };
    const known = Array.isArray(r.known) ? r.known.filter((x): x is string => typeof x === 'string') : [];
    const texts = (r.texts && typeof r.texts === 'object' ? r.texts : {}) as Record<string, unknown>;
    const paragraphs = known.flatMap((ref) => (typeof texts[ref] === 'string' && (texts[ref] as string).trim() ? [{ ref, text: texts[ref] as string }] : []));
    return { selectable: false, pages: [], paragraphs };
}
