/**
 * Text a person selected on the pages of a Word file in the file panel beside the chat, mapped to the
 * document's own paragraphs. The pages are the renderer's PDF, so a selection arrives as the text the
 * PDF's text layer gave (`quote`) and the page it was on, never as an id.
 *
 *   matchQuotes(stories, quotes, pageCount?)   pure: which paragraphs each quote covers
 *   run(pkg, args)                              the 'docx.quotes' worker job over a package
 *       args   { quotes: [{ quote, page }], refs?: ["p:<id>"], pageCount?, textClip? (300..4000, default 300) }
 *       result { matches: [{ page, refs, note? }], known: [ref], unknown: [ref], texts: { ref: text } }
 *
 * The match is a plain string search: both sides lose their whitespace and soft hyphens, are folded
 * with NFKC (ligatures) and lower-cased (a PDF shows small caps and "all caps" as capitals), so
 * spacing differences between the PDF's text and the document do not matter. A quote that runs over
 * several paragraphs covers each of them. Several matches: the ones whose place in the body falls on
 * or next to the quote's page (of those the paragraph the quote is the whole of, else the ones it
 * starts), else the first with a note. No match: whole lines of the quote are
 * tried (a list number or bullet in front of a line is dropped); still none leaves `refs` empty, and
 * the caller passes the quote on as an area of that page. A hyphen at the end of a line is the
 * page's hyphenation, not the document's text: when the quote as it is matches nothing, it is
 * tried again without those hyphens ("Arbeids-" + "ongeschiktheids-" → "Arbeidsongeschiktheids").
 *
 * Paragraph refs are "p:<id>" with the id of ../ooxml/docx/model.mts.
 */
import type { OoxmlPackage } from '../ooxml/package.mts';
import { openDocx, type DocxModel } from '../ooxml/docx/model.mts';

export interface QuoteInput {
    quote: string;
    page: number;
}

export interface QuoteMatch {
    page: number;
    refs: string[];
    note?: string;
}

/** A story's paragraphs as plain text, in order; `body` marks the story whose place maps to pages. */
export interface QuoteStory {
    body: boolean;
    paragraphs: Array<{ ref: string; text: string }>;
}

interface Indexed {
    text: string;
    /** Per paragraph: its ref, its story, where its folded text starts and ends in `text`. */
    spans: Array<{ ref: string; story: number; start: number; end: number }>;
    /** Where the body's folded text ends (its text starts at 0). */
    bodyEnd: number;
}

/** The story separator: never produced by fold(), so no match runs from one story into the next. */
const STORY_BREAK = '\u0000';
const SOFT_HYPHEN = '­';
/** A folded quote shorter than this matches too much to mean anything. */
const MIN_FOLDED = 3;
/** "On or next to the page": this many pages either side. */
const NEAR_PAGES = 1;
const TEXT_CLIP = 300;

/** The text as it is compared: NFKC, lower case, no whitespace, no soft hyphens. */
export function fold(text: string): string {
    let out = '';
    for (const ch of text.normalize('NFKC').toLowerCase()) {
        if (ch === SOFT_HYPHEN || ch.trim() === '') continue;
        out += ch;
    }
    return out;
}

function indexStories(stories: readonly QuoteStory[]): Indexed {
    let text = '';
    let bodyEnd = 0;
    const spans: Indexed['spans'] = [];
    stories.forEach((story, s) => {
        if (s > 0) text += STORY_BREAK;
        for (const p of story.paragraphs) {
            const start = text.length;
            text += fold(p.text);
            spans.push({ ref: p.ref, story: s, start, end: text.length });
        }
        if (story.body) bodyEnd = text.length;
    });
    return { text, spans, bodyEnd };
}

function allIndexes(hay: string, needle: string): number[] {
    const out: number[] = [];
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) out.push(at);
    return out;
}

/** The refs of the paragraphs a match from `start` of `length` folded characters covers. */
function refsAt(index: Indexed, start: number, length: number): string[] {
    const end = start + length;
    return index.spans.filter((p) => p.end > p.start && p.start < end && p.end > start).map((p) => p.ref);
}

/** The page a place in the body falls on, estimated by its share of the body's text. */
function pageAt(index: Indexed, start: number, pageCount: number): number | null {
    if (start >= index.bodyEnd || index.bodyEnd === 0) return null;
    return Math.min(pageCount, Math.floor((start / index.bodyEnd) * pageCount) + 1);
}

/**
 * Of several matches on the same pages, the paragraph the quote is the whole of (a clicked heading), else the
 * paragraphs it starts (a clicked first line), else all of them.
 */
function preferParagraphs(index: Indexed, starts: number[], length: number): number[] {
    if (starts.length <= 1) return starts;
    const whole = starts.filter((s) => index.spans.some((p) => p.start === s && p.end === s + length));
    if (whole.length) return whole;
    const first = starts.filter((s) => index.spans.some((p) => p.start === s && p.end > p.start));
    return first.length ? first : starts;
}

function pickMatches(index: Indexed, starts: number[], q: QuoteInput, pageCount: number | undefined, length: number): { starts: number[]; note?: string } {
    if (starts.length <= 1) return { starts };
    if (pageCount && pageCount > 0) {
        const near = starts.filter((s) => {
            const page = pageAt(index, s, pageCount);
            return page === null || Math.abs(page - q.page) <= NEAR_PAGES;
        });
        if (near.length) return { starts: preferParagraphs(index, near, length) };
    }
    return { starts: [starts[0] as number], note: `This text appears ${starts.length} times; the first is used.` };
}

const LINE_END_HYPHENS = ['-', '\u2010', '\u2011'];

/** A line without the hyphen the page put at its end when it broke a word there (null when it has none). */
function unhyphenated(line: string): string | null {
    const trimmed = line.trimEnd();
    const last = trimmed.slice(-1);
    return trimmed.length > 1 && LINE_END_HYPHENS.includes(last) ? trimmed.slice(0, -1) : null;
}

/** The quote with every line-end hyphen dropped, or null when no line ends in one. */
function withoutLineEndHyphens(quote: string): string | null {
    const lines = quote.split('\n');
    const cut = lines.map((l) => unhyphenated(l));
    return cut.some((c) => c !== null) ? lines.map((l, i) => cut[i] ?? l).join('\n') : null;
}

/** The lines of a quote worth matching on their own, each also without a leading list mark or a line-end hyphen. */
function lineCandidates(quote: string): string[] {
    const out: string[] = [];
    for (const line of quote.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        out.push(trimmed);
        const cut = unhyphenated(trimmed);
        if (cut) out.push(cut);
        const space = trimmed.indexOf(' ');
        if (space > 0 && space <= 4) out.push(trimmed.slice(space + 1));
    }
    return out;
}

/** The match of the whole quote (folded), or null. */
function wholeMatch(index: Indexed, quote: string, q: QuoteInput, pageCount: number | undefined): QuoteMatch | null {
    const whole = fold(quote);
    if (whole.length < MIN_FOLDED) return null;
    const found = allIndexes(index.text, whole);
    if (!found.length) return null;
    const picked = pickMatches(index, found, q, pageCount, whole.length);
    const refs = [...new Set(picked.starts.flatMap((s) => refsAt(index, s, whole.length)))];
    return picked.note ? { page: q.page, refs, note: picked.note } : { page: q.page, refs };
}

function matchOne(index: Indexed, q: QuoteInput, pageCount: number | undefined): QuoteMatch {
    const joined = withoutLineEndHyphens(q.quote);
    const whole = wholeMatch(index, q.quote, q, pageCount) ?? (joined === null ? null : wholeMatch(index, joined, q, pageCount));
    if (whole) return whole;
    const refs = new Set<string>();
    for (const line of lineCandidates(q.quote)) {
        const folded = fold(line);
        if (folded.length < MIN_FOLDED) continue;
        const found = allIndexes(index.text, folded);
        if (!found.length) continue;
        for (const s of pickMatches(index, found, q, pageCount, folded.length).starts) for (const r of refsAt(index, s, folded.length)) refs.add(r);
    }
    return { page: q.page, refs: [...refs] };
}

/** Which paragraphs each quote covers (empty refs: none was found). */
export function matchQuotes(stories: readonly QuoteStory[], quotes: readonly QuoteInput[], pageCount?: number): QuoteMatch[] {
    const index = indexStories(stories);
    return quotes.map((q) => matchOne(index, q, pageCount));
}

/** The document's stories as plain paragraphs, the body first. */
export function storiesOf(model: DocxModel): QuoteStory[] {
    return model.stories.map((story) => ({
        body: story === model.body,
        paragraphs: story.paragraphs.map((p) => ({ ref: `p:${p.id}`, text: p.pt.text })),
    }));
}

/** Longest paragraph text a caller may ask for (the file panel outlines a changed paragraph by it). */
const MAX_TEXT_CLIP = 4000;

function clip(text: string, max = TEXT_CLIP): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

interface QuotesArgs { quotes?: unknown; refs?: unknown; pageCount?: unknown; textClip?: unknown }

function quotesOf(raw: unknown): QuoteInput[] {
    if (!Array.isArray(raw)) return [];
    return raw.filter((q): q is QuoteInput => !!q && typeof (q as QuoteInput).quote === 'string' && Number.isInteger((q as QuoteInput).page));
}

/** The 'docx.quotes' job: the quotes mapped, the given paragraph refs checked, and each paragraph's text (clipped). */
export function run(pkg: OoxmlPackage, args: unknown): { result: { matches: QuoteMatch[]; known: string[]; unknown: string[]; texts: Record<string, string> } } {
    const a = (args && typeof args === 'object' ? args : {}) as QuotesArgs;
    const model = openDocx(pkg);
    const stories = storiesOf(model);
    const pageCount = typeof a.pageCount === 'number' && a.pageCount > 0 ? a.pageCount : undefined;
    const matches = matchQuotes(stories, quotesOf(a.quotes), pageCount);
    const byRef = new Map(stories.flatMap((s) => s.paragraphs).map((p) => [p.ref, p.text]));
    const asked = Array.isArray(a.refs) ? a.refs.filter((r): r is string => typeof r === 'string') : [];
    const known: string[] = [];
    const unknown: string[] = [];
    for (const ref of [...new Set([...matches.flatMap((m) => m.refs), ...asked])]) (byRef.has(ref) ? known : unknown).push(ref);
    const textClip = typeof a.textClip === 'number' && Number.isInteger(a.textClip) ? Math.min(MAX_TEXT_CLIP, Math.max(TEXT_CLIP, a.textClip)) : TEXT_CLIP;
    const texts = Object.fromEntries(known.map((ref) => [ref, clip(byRef.get(ref) ?? '', textClip)]));
    return { result: { matches, known, unknown, texts } };
}
