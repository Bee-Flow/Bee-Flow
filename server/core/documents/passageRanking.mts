/**
 * The pages of a file that best answer a question, without a model call or an
 * embedding: a small term-weighting score (a word that is rare in the file
 * counts more than one on every page), a bonus for the exact phrase, and a
 * bonus for pages that hold more of the words asked for.
 *
 * Fast enough to run on every read_file call over a few hundred pages, and
 * good at what a person asks a long contract or report about: a name, a
 * number, a clause, a reference.
 */

import type { FilePage } from './pageMarks.mts';

/** Words that say nothing about where an answer is (English and Dutch). */
const STOP_WORDS = new Set([
    'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'by', 'with', 'is', 'are', 'was', 'were',
    'be', 'it', 'this', 'that', 'what', 'which', 'who', 'how', 'when', 'where', 'does', 'do', 'from', 'about',
    'de', 'het', 'een', 'en', 'of', 'van', 'te', 'in', 'op', 'aan', 'voor', 'met', 'is', 'zijn', 'was', 'waren',
    'dat', 'die', 'dit', 'wat', 'wie', 'hoe', 'wanneer', 'waar', 'er', 'om', 'bij', 'over', 'naar',
]);

/** Is this character part of a word (a letter or a digit in any script)? */
function isWordChar(ch: string): boolean {
    return ch.toLowerCase() !== ch.toUpperCase() || (ch >= '0' && ch <= '9');
}

/** The distinct search terms of a query, lower case, stop words left out. */
export function queryTerms(query: string): string[] {
    const terms: string[] = [];
    let word = '';
    const flush = () => {
        if (word.length >= 2 && !STOP_WORDS.has(word)) terms.push(word);
        else if (word.length === 1 && word >= '0' && word <= '9') terms.push(word);
        word = '';
    };
    for (const ch of String(query || '').toLowerCase()) {
        if (isWordChar(ch)) word += ch;
        else flush();
    }
    flush();
    return [...new Set(terms)];
}

/** How often `needle` occurs in `hay` (both lower case). */
function occurrences(hay: string, needle: string): number {
    let count = 0;
    for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) count++;
    return count;
}

/** Collapse runs of whitespace, lower case: the form the phrase bonus compares. */
function normalised(text: string): string {
    let out = '';
    let space = false;
    for (const ch of text.toLowerCase()) {
        const isSpace = ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r';
        if (isSpace) { space = true; continue; }
        if (space && out) out += ' ';
        space = false;
        out += ch;
    }
    return out;
}

export interface RankedPage extends FilePage {
    score: number;
}

/**
 * The pages that match the query, best first. Empty when no page holds any of
 * its words.
 */
export function rankPages(pages: FilePage[], query: string): RankedPage[] {
    const terms = queryTerms(query);
    const phrase = normalised(String(query || '').trim());
    if (terms.length === 0 && !phrase) return [];
    const lower = pages.map(p => p.text.toLowerCase());
    const total = pages.length;
    const idf = new Map<string, number>();
    for (const term of terms) {
        const df = lower.reduce((n, text) => n + (text.includes(term) ? 1 : 0), 0);
        idf.set(term, Math.log(1 + total / (1 + df)));
    }
    const idfSum = [...idf.values()].reduce((a, b) => a + b, 0) || 1;
    const ranked: RankedPage[] = [];
    pages.forEach((page, i) => {
        let score = 0;
        let found = 0;
        for (const term of terms) {
            const tf = occurrences(lower[i], term);
            if (tf === 0) continue;
            found++;
            score += (1 + Math.log(tf)) * (idf.get(term) || 0);
        }
        const hasPhrase = phrase.length >= 3 && normalised(page.text).includes(phrase);
        if (hasPhrase) score += 3 * idfSum;
        if (terms.length > 1 && found > 0) score *= 1 + found / terms.length;
        if (score > 0) ranked.push({ ...page, score });
    });
    return ranked.sort((a, b) => b.score - a.score || a.page - b.page);
}
