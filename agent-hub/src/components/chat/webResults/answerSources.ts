/**
 * The web sources of the answer whose text is being drawn, for the links in that text: a link to one of them is a
 * citation and is drawn as a source chip (./SourceChip.tsx). Outside a chat answer the list is empty and every link
 * stays as it always was.
 *
 *   AnswerSourcesContext                 the merged sources of the answer on screen; empty everywhere else
 *   sourceForHref(sources, href)         the source a link points at, or null
 *   isCitationLink(link)                 whether a link stands as a citation after a claim (the chip rule)
 */
import { createContext } from 'react';
import type { WebSearchSource } from './webResultsModel';
import { pageAddress, samePage } from './webSourceFacts';

const NONE: readonly WebSearchSource[] = Object.freeze([]);

export const AnswerSourcesContext = createContext<readonly WebSearchSource[]>(NONE);

/** The empty list, shared, for an answer without web sources. */
export const NO_ANSWER_SOURCES = NONE;

/**
 * The source of the answer that this link opens; null when it is none of them. The same page first (the key the
 * sources list is merged on, which keeps the parameters that identify a page), then the page address as an
 * answer may write it (no protocol, www or closing slash), when neither address carries parameters.
 */
export function sourceForHref<T extends WebSearchSource>(sources: readonly T[], href: string | undefined): T | null {
    if (!href || !sources.length) return null;
    const page = samePage(href);
    const exact = sources.find((s) => samePage(s.url) === page);
    if (exact) return exact;
    // Parameters can be what tells two pages apart (`?id=1` and `?id=2`), so the shorter form only matches
    // between addresses that carry none.
    if (href.includes('?')) return null;
    const key = pageAddress(href);
    if (!key) return null;
    return sources.find((s) => !s.url.includes('?') && pageAddress(s.url) === key) ?? null;
}

/** The name a chip shows: the site's own name, else its domain without www. */
export function chipLabel(source: { site?: string; host: string }): string {
    return source.site || withoutWww(source.host);
}

function withoutWww(text: string): string {
    const lower = text.trim().toLowerCase();
    return lower.startsWith('www.') ? lower.slice(4) : lower;
}

/** A markdown link as written: `[text](address)`, used to step over the other citations of the same parentheses. */
const MARKDOWN_LINK = /\[[^\]\n]*\]\([^)\s]*\)/g;
const SEPARATORS = ' \t,;';

function trimSeparatorsEnd(text: string): string {
    let end = text.length;
    while (end > 0 && SEPARATORS.includes(text.charAt(end - 1))) end -= 1;
    return text.slice(0, end);
}

function trimSeparatorsStart(text: string): string {
    let at = 0;
    while (at < text.length && SEPARATORS.includes(text.charAt(at))) at += 1;
    return text.slice(at);
}

/**
 * The link stands inside parentheses with nothing but other links beside it: "claim ([Site](url))" or
 * "claim ([A](u), [B](v))". Text next to it inside the parentheses ("(see [A](u), page 3)") makes it prose.
 */
function standsInParentheses(markdown: string, start: number, end: number): boolean {
    const lineStart = markdown.lastIndexOf('\n', start - 1) + 1;
    const nextBreak = markdown.indexOf('\n', end);
    const lineEnd = nextBreak === -1 ? markdown.length : nextBreak;
    const before = trimSeparatorsEnd(markdown.slice(lineStart, start).replace(MARKDOWN_LINK, ''));
    const after = trimSeparatorsStart(markdown.slice(end, lineEnd).replace(MARKDOWN_LINK, ''));
    return before.endsWith('(') && after.startsWith(')');
}

export interface LinkInText {
    /** The words of the link as the answer wrote them. */
    text: string;
    href: string;
    source: { site?: string; host: string };
    /** The markdown the link was read from and where the link stands in it; absent when unknown. */
    markdown?: string;
    start?: number;
    end?: number;
}

/**
 * The chip rule. A link to one of the answer's sources is drawn as a chip when it reads as a citation after a claim:
 *   - its text is the site's name or domain (ignoring case and "www."), or the bare address itself; or
 *   - it stands inside parentheses on its own (only other links beside it).
 * Any other link text (an article title used as words of the sentence) stays an ordinary link, so the sentence
 * keeps reading as written.
 */
export function isCitationLink({ text, href, source, markdown, start, end }: LinkInText): boolean {
    const said = withoutWww(text);
    if (said) {
        const names = [source.site ?? '', source.host].map(withoutWww).filter(Boolean);
        if (names.includes(said)) return true;
        if (pageAddress(said) === pageAddress(href)) return true;
    }
    if (markdown && typeof start === 'number' && typeof end === 'number' && start >= 0 && end <= markdown.length && start < end) {
        return standsInParentheses(markdown, start, end);
    }
    return false;
}
