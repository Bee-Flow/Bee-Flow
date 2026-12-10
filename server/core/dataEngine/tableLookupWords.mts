/**
 * Table lookup (./tableLookup.mts): what a word search that found nothing answers.
 *
 * A search needs every word. When no row holds all of them, the model learns per
 * word how many rows it finds on its own (with the lookup's other filters), and,
 * for the best of those words, which words occur most often in rows that hold it.
 * A table of English product names searched with Dutch words then answers
 * `"torvel" 3,012 rows, "lastscheider" 0; with "torvel": LOAD (210), DISCONNECTOR (190)`,
 * and the next search can use the table's own words.
 *
 * Cost per empty lookup: one count per word (at most MAX_ALONE_WORDS, the count path
 * of a lookup with its cap and statement deadline) and one sample read of at most
 * SAMPLE_ROWS rows per matching word (at most MAX_SAMPLED_WORDS), only of the searched
 * columns. Every read goes through the query compiler with the target's access filter,
 * on columns the plan already may search: nothing is read that the lookup could not.
 * Only single words and counts reach the answer, never a cell.
 *
 * The other side: an answer that holds fewer rows than match gets a note (partNote)
 * that it is a part, so a page is not presented as the whole answer.
 */

import { createRequire } from 'node:module';
import { lookupFilters } from './tableLookupParse.mts';
import { isQueryTimeout } from './queryTimeout.mts';
import { countCap, isObj } from './tableLookupShape.mts';
import type { Lookup, LookupEntry, LookupPlan, LookupTarget, Row, WordFeedback } from './tableLookupShape.mts';
import { countRows, readOf } from './tableLookupRows.mts';

const nodeRequire = createRequire(import.meta.url);

type QueryCompiler = { compileRecordList(t: unknown, o: Record<string, unknown>, a: unknown, r?: unknown): { sql: string; params: unknown[]; limit: number } };
const qc = (): QueryCompiler => nodeRequire('./queryCompiler') as QueryCompiler;

/** Search words that are counted alone. */
export const MAX_ALONE_WORDS = 5;
/** Matching words whose rows are sampled for common words. */
export const MAX_SAMPLED_WORDS = 2;
/** Rows of one sample. */
export const SAMPLE_ROWS = 200;
/** Common words answered per sampled word. */
export const COMMON_WORDS = 15;
/** A token longer than this is a code or a blob, not a word to suggest. */
const MAX_WORD_LENGTH = 30;
/** From this many sampled rows on, a suggested word occurs in at least two of them. */
const MIN_ROWS_FOR_REPEAT = 5;

/** Words that say nothing about what a row is (English, Dutch, German, French). */
const STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'from', 'into', 'per', 'not', 'are', 'was', 'this', 'that', 'other', 'all', 'any', 'without',
    'een', 'het', 'van', 'voor', 'met', 'aan', 'naar', 'bij', 'tot', 'uit', 'die', 'dat', 'dit', 'zijn', 'ook', 'niet', 'zonder', 'incl', 'excl',
    'der', 'das', 'und', 'mit', 'für', 'von', 'zum', 'zur', 'ein', 'eine', 'oder', 'ohne', 'auf', 'bei',
    'les', 'des', 'une', 'pour', 'avec', 'sur', 'dans', 'sans', 'par', 'aux',
]);

function rowsOf(res: unknown): Row[] {
    if (Array.isArray(res)) return res as Row[];
    if (isObj(res) && Array.isArray(res.rows)) return res.rows as Row[];
    return [];
}

/** A letter (of a script with case) or a digit; tested one character at a time. */
function isWordChar(ch: string): boolean {
    return (ch >= '0' && ch <= '9') || ch.toLowerCase() !== ch.toUpperCase();
}

/** The words of one text as typed, split on everything that is not a letter or a digit. */
export function wordsIn(text: string): string[] {
    const out: string[] = [];
    let word = '';
    for (const ch of text) {
        if (isWordChar(ch)) { word += ch; continue; }
        if (word) out.push(word);
        word = '';
    }
    if (word) out.push(word);
    return out;
}

function isDigits(word: string): boolean {
    for (const ch of word) if (ch < '0' || ch > '9') return false;
    return true;
}

/** Whether a word from a row may be suggested: not a word a search word matches, no number, no short or stop word. */
function suggestible(lower: string, terms: string[]): boolean {
    if (lower.length < 3 || lower.length > MAX_WORD_LENGTH || isDigits(lower) || STOP_WORDS.has(lower)) return false;
    return !terms.some((t) => lower.startsWith(t));
}

/**
 * The words that occur in the most rows of a sample, each counted once per row, in
 * the form first seen: the search words, numbers, short and stop words left out.
 */
export function commonWords(rows: Row[], columns: string[], terms: string[], top = COMMON_WORDS): Array<{ word: string; rows: number }> {
    const counts = new Map<string, { word: string; rows: number }>();
    for (const row of rows) {
        const seen = new Set<string>();
        for (const col of columns) {
            const v = row[col];
            if (typeof v !== 'string') continue;
            for (const w of wordsIn(v)) {
                const lower = w.toLowerCase();
                if (seen.has(lower) || !suggestible(lower, terms)) continue;
                seen.add(lower);
                const hit = counts.get(lower);
                if (hit) hit.rows += 1; else counts.set(lower, { word: w, rows: 1 });
            }
        }
    }
    // In a sample of a few rows every word counts; in a larger one a word of one row is a code, not a common word.
    const least = rows.length >= MIN_ROWS_FOR_REPEAT ? 2 : 1;
    return [...counts.values()].filter((c) => c.rows >= least).sort((a, b) => b.rows - a.rows).slice(0, top);
}

/** A lookup with only one of its search words: the same filters otherwise. */
function withWord(plan: LookupPlan, lookup: Lookup, word: string): ReturnType<typeof lookupFilters> {
    return lookupFilters(plan, { ...lookup, terms: [word] });
}

/** Per search word, how many rows it finds alone; a count past the cap is "at least" the cap. */
async function aloneCounts(target: LookupTarget, plan: LookupPlan, lookup: Lookup, terms: string[]): Promise<WordFeedback['alone']> {
    const cap = countCap();
    const out: WordFeedback['alone'] = [];
    for (const word of terms) {
        const { filters, match } = withWord(plan, lookup, word);
        const n = await countRows(target, filters, match);
        out.push(n !== null && n > cap ? { word, rows: cap, atLeast: true } : { word, rows: n });
    }
    return out;
}

/** A sample of the rows that hold one word, only the searched columns; a read past the deadline answers none. */
async function sampleRows(target: LookupTarget, plan: LookupPlan, lookup: Lookup, word: string): Promise<Row[]> {
    const { filters, match } = withWord(plan, lookup, word);
    const c = qc().compileRecordList(target.tableMeta, {
        filters, match, limit: SAMPLE_ROWS, maxLimit: SAMPLE_ROWS, dialect: target.dialect,
    }, target.accessFilter, { ...readOf(target, filters), fields: plan.searchFields });
    try {
        return rowsOf(await target.query(c.sql, c.params)).slice(0, c.limit);
    } catch (e) {
        if (isQueryTimeout(e)) return [];
        throw e;
    }
}

/** The words to sample: those that find rows, most rows first, an uncounted one after the counted. */
function sampledWords(alone: WordFeedback['alone']): string[] {
    const rank = (r: number | null): number => (r === null ? 0.5 : r);
    return alone.filter((a) => a.rows === null || a.rows > 0)
        .sort((a, b) => rank(b.rows) - rank(a.rows))
        .slice(0, MAX_SAMPLED_WORDS)
        .map((a) => a.word);
}

/**
 * For a lookup whose search of two or more words found nothing: each word alone and
 * the words common in rows with the best of them. Null for any other lookup.
 */
export async function wordFeedback(target: LookupTarget, plan: LookupPlan, lookup: Lookup): Promise<WordFeedback | null> {
    if (lookup.terms.length < 2 || !plan.searchFields.length) return null;
    const terms = lookup.terms.slice(0, MAX_ALONE_WORDS);
    const alone = await aloneCounts(target, plan, lookup, terms);
    const common: WordFeedback['common'] = [];
    for (const word of sampledWords(alone)) {
        const rows = await sampleRows(target, plan, lookup, word);
        const words = commonWords(rows, plan.searchFields, lookup.terms);
        if (words.length) common.push({ word, words });
    }
    return { alone, common };
}

const fmt = (n: number): string => n.toLocaleString('en-US');

/**
 * The note of an answer that holds only part of the matching rows, or null when it
 * holds them all: a model should not present a page as the whole answer.
 */
export function partNote(e: LookupEntry, returned: number): string | null {
    const total = e.total ?? e.rows.length;
    if (!e.hasMore && total <= returned) return null;
    let of = fmt(total);
    if (e.countUnknown) of = `more than ${of}`;
    else if (e.capped) of = `at least ${of}`;
    return `These are ${returned} of ${of} matching rows; do not present them as all of them. `
        + 'For the cheapest, largest or newest, sort on that column; otherwise narrow the search, or say how many there are (aggregate counts them).';
}

/** One note for the lookups of a batch that hold only part of their matching rows. */
export function batchPartNote(entries: LookupEntry[], perLookup: number[]): string | null {
    const part = entries.filter((e) => partNote(e, perLookup[e.i] ?? 0) !== null).map((e) => e.i);
    if (!part.length) return null;
    return `Lookup(s) ${part.join(', ')} hold only part of their matching rows (total in lookups); do not present them as all of them. `
        + 'For the cheapest, largest or newest, sort on that column; otherwise narrow the search, or say how many there are.';
}

function aloneText(a: WordFeedback['alone'][number]): string {
    if (a.rows === null) return `"${a.word}" too many rows to count in time`;
    return `"${a.word}" ${a.atLeast ? 'at least ' : ''}${fmt(a.rows)}${a.rows > 0 ? (a.rows === 1 && !a.atLeast ? ' row' : ' rows') : ''}`;
}

/** The note of one lookup's word feedback: only the search words, suggested single words and counts. */
export function wordNote(fb: WordFeedback): string {
    const head = `No row holds all of the words. Alone: ${fb.alone.map(aloneText).join(', ')}.`;
    if (!fb.common.length) {
        return `${head} The table may use other words, abbreviations or another language: search again with other words, or call find_values.`;
    }
    const lists = fb.common.map((c) => `Words that often occur in rows with "${c.word}": ${c.words.map((w) => `${w.word} (${fmt(w.rows)})`).join(', ')}.`);
    return `${head} ${lists.join(' ')} The table may use other words, abbreviations or another language: search again with words from this list.`;
}
