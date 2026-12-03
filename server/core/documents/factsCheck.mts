/**
 * Did the facts survive a rebuild? The text of the file the person gave the chat (read again from its original
 * bytes, so real values) against the text of the document the AI made from it:
 *
 *   - amounts and numbers, dates, percentages, IBANs, e-mail addresses, phone numbers, postcodes, names and codes
 *     with digits (./factsScan.mts), compared as multisets of their keys: one that is gone is `missing`, one whose
 *     value differs (paired by the word before it, or in order for amounts and dates) is `changed`, one that is
 *     there fewer times than before is `fewer` (a note: a restyle may show a total once instead of twice);
 *   - an amount, number or percentage is found wherever it stands in the new text, also glued to a word or a sign
 *     ("Btw21%€ 379,55"): the new text is scanned once more with spaces at such joints (`looseText`);
 *   - sentences of six words or more: each needs a counterpart in the new text holding at least 90% of its words,
 *     else it is `reworded` (40% or more, a note) or `missing`; a sentence that only points to a place in the layout
 *     ("on the next page you find the totals") is no fact and is not checked;
 *   - Privacy Shield placeholders such as `[person_1]` left in the new text: an error, the real value is not there;
 *   - headings, labels and table headers (./factsLabels.mts): one that is gone is `missing`, a renamed column header
 *     or field label is in `changedLabels`, text the source does not have is `added` (a note). A word the line end
 *     cut in two ("info@voltaris-" / "installatie.example") is read whole first.
 *
 * `wordForWord` is true only when nothing is missing, changed, renamed, reworded or added.
 *
 * Pure: two texts in, a report out. Plain string scanning, no regular expression over the document text.
 */
import { maskedTokensIn } from '../privacy/maskedTokens.mts';
import { isDigit, isUpper, lettersOnly, scanFacts, wordsOf, type Fact, type FactKind, type Word } from './factsScan.mts';
import { compareLabels, joinWrapped } from './factsLabels.mts';

export type IssueKind = FactKind | 'sentence' | 'text';

export interface FactIssue {
    kind: IssueKind;
    /** As the source has it. */
    text: string;
    /** What the new text has in its place (changed). */
    now?: string;
    /** How often the source and the new text have it (fewer). */
    count?: number;
    nowCount?: number;
}

export interface FactsCheckResult {
    /** Nothing missing or changed and no placeholder left: the check has nothing to say. Reworded sentences are a note. */
    ok: boolean;
    /** Distinct amounts, names, dates and the like in the source, and how many of them the new text has. */
    facts: number;
    kept: number;
    sentences: number;
    sentencesKept: number;
    missing: FactIssue[];
    changed: FactIssue[];
    fewer: FactIssue[];
    reworded: FactIssue[];
    /** A column header or field label of the source under another name in the new text ("Prijs" → "Prijs excl. btw"). */
    changedLabels: FactIssue[];
    /** Text of the new document that the source does not have. */
    added: FactIssue[];
    /** Nothing missing, changed, renamed, reworded, added or left as a placeholder. */
    wordForWord: boolean;
    placeholders: string[];
    /** The source has no readable text (a scan): nothing was checked. */
    sourceEmpty: boolean;
    /** A text was longer than `maxChars` and was checked up to there. */
    truncated: boolean;
}

export interface FactsCheckOptions {
    /** Characters of each text that are checked. */
    maxChars?: number;
}

const DEFAULT_MAX_CHARS = 200_000;
const KEPT_OVERLAP = 0.9;
const REWORDED_OVERLAP = 0.4;
const MIN_SENTENCE_WORDS = 6;
/** Words starting with a small letter a sentence needs: an address line or a table row is no sentence. */
const MIN_PLAIN_WORDS = 4;
const MAX_SENTENCES = 1000;
/** Kinds whose leftovers pair in order when no word before them matches. */
const PAIRS_IN_ORDER = new Set<string>(['n', 'percent', 'date']);

/** The pages of a source as one text, where a line that comes back on a later page (a footer, a page number) counts once. */
export function withoutRepeatedLines(pages: readonly (readonly string[])[]): string {
    const firstPage = new Map<string, number>();
    const out: string[] = [];
    pages.forEach((lines, page) => {
        const kept: string[] = [];
        for (const line of lines) {
            const key = [...line.trim()].map((ch) => (isDigit(ch) ? '#' : ch)).join('');
            const seen = firstPage.get(key);
            if (seen === undefined) firstPage.set(key, page);
            if (seen === undefined || seen === page) kept.push(line);
        }
        out.push(kept.join('\n'));
    });
    return out.join('\n\n');
}

/** The comparison group of a fact: amounts and numbers are one ("€1975.30" in the source, "1.975,30" in a table). */
const groupOf = (fact: Fact): string => (fact.kind === 'amount' || fact.kind === 'number' ? 'n' : fact.kind);
const slotOf = (fact: Fact): string => `${groupOf(fact)}|${fact.key}`;

function countBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
    const out = new Map<string, T[]>();
    for (const item of items) {
        const key = keyOf(item);
        const list = out.get(key);
        if (list) list.push(item);
        else out.set(key, [item]);
    }
    return out;
}

interface FactOutcome { facts: number; kept: number; missing: FactIssue[]; changed: FactIssue[]; fewer: FactIssue[] }

/** Pair the source facts that are gone with the new facts nobody asked for: a changed value, else missing. */
function pairLeftovers(gone: Fact[], extras: Fact[]): { missing: FactIssue[]; changed: FactIssue[] } {
    const missing: FactIssue[] = [];
    const changed: FactIssue[] = [];
    const free = [...extras];
    for (const fact of gone) {
        const group = groupOf(fact);
        let at = free.findIndex((e) => groupOf(e) === group && !!fact.context && e.context === fact.context);
        if (at < 0 && PAIRS_IN_ORDER.has(group)) at = free.findIndex((e) => groupOf(e) === group);
        const kind: FactKind = fact.kind === 'number' && at >= 0 && free[at]?.kind === 'amount' ? 'amount' : fact.kind;
        if (at < 0) missing.push({ kind, text: fact.text });
        else changed.push({ kind, text: fact.text, now: (free.splice(at, 1)[0] as Fact).text });
    }
    return { missing, changed };
}

const isLetter = (ch: string): boolean => ch.toLowerCase() !== ch.toUpperCase();
const SIGNS = new Set(['%', '€', '$', '£']);

/**
 * The text with a space wherever a number touches a letter or a sign ("Btw21%€379,55" → "Btw 21 % € 379,55"), so a
 * number or percentage is found wherever it stands, whatever is glued to it.
 */
export function looseText(text: string): string {
    let out = '';
    let previous = '';
    for (const ch of text) {
        const joint = (isDigit(previous) && (isLetter(ch) || SIGNS.has(ch))) || ((isLetter(previous) || SIGNS.has(previous)) && isDigit(ch)) || (SIGNS.has(ch) && previous !== ' ' && previous !== '');
        out += joint ? ` ${ch}` : ch;
        previous = ch;
    }
    return out;
}

function compareFacts(source: string, rebuilt: string): FactOutcome {
    const before = countBy(scanFacts(source), slotOf);
    const afterFacts = [...scanFacts(rebuilt), ...scanFacts(looseText(rebuilt)).filter((f) => f.kind !== 'name' && f.kind !== 'code')];
    const strict = countBy(scanFacts(rebuilt).filter((f) => f.kind !== 'name'), slotOf);
    const loose = countBy(afterFacts.filter((f) => f.kind !== 'name'), slotOf);
    const after = new Map([...loose].map(([slot, list]) => [slot, strict.get(slot) ?? list]));
    // A name of the source is kept when the new text has the word anywhere, at the start of a line too.
    const words = countBy(wordsOf(rebuilt).filter((w) => w.core), (w) => `name|${w.core.toLowerCase()}`);
    const gone: Fact[] = [];
    const fewer: FactIssue[] = [];
    for (const [slot, list] of before) {
        const have = (slot.startsWith('name|') ? words.get(slot) : after.get(slot))?.length ?? 0;
        const first = list[0] as Fact;
        if (have === 0) gone.push(first);
        else if (have < list.length) fewer.push({ kind: first.kind, text: first.text, count: list.length, nowCount: have });
    }
    const extras = [...after].filter(([slot]) => !before.has(slot)).map(([, list]) => list[0] as Fact);
    const { missing, changed } = pairLeftovers(gone, extras);
    return { facts: before.size, kept: before.size - gone.length, missing, changed, fewer };
}

/**
 * Phrases of a sentence that only points to a place in the layout ("on the next page you find the totals"): such a
 * sentence is no fact of the document, and a rebuild that lays the pages out anew rightly drops it.
 */
const PAGE_POINTERS: readonly string[] = [
    'volgende pagina', 'vorige pagina', 'zie pagina', 'op pagina', 'deze pagina', 'andere zijde', 'ommezijde', 'hieronder vindt', 'hierboven',
    'next page', 'previous page', 'see page', 'on page', 'this page', 'overleaf', 'below you find', 'see below', 'see above',
];

export const pointsToPage = (text: string): boolean => {
    const lower = text.toLowerCase();
    return PAGE_POINTERS.some((p) => lower.includes(p));
};

/** A sentence: its words (letters only, lower-cased) and its text. */
interface Sentence { words: string[]; text: string; plain: number }

function sentencesOf(text: string): Sentence[] {
    const out: Sentence[] = [];
    let current: Word[] = [];
    const flush = () => {
        if (!current.length) return;
        const letterWords = current.filter((w) => lettersOnly(w.core));
        out.push({
            words: letterWords.map((w) => w.core.toLowerCase()),
            text: text.slice((current[0] as Word).start, (current[current.length - 1] as Word).rawEnd),
            plain: letterWords.filter((w) => !isUpper(w.core[0] as string)).length,
        });
        current = [];
    };
    for (const word of wordsOf(text)) {
        if (word.initial) flush();
        current.push(word);
    }
    flush();
    return out;
}

/** The share of `words` (with repeats) found in `bag`. */
function containment(words: readonly string[], bag: ReadonlyMap<string, number>): number {
    const left = new Map(bag);
    let found = 0;
    for (const w of words) {
        const n = left.get(w) ?? 0;
        if (n > 0) { found += 1; left.set(w, n - 1); }
    }
    return words.length ? found / words.length : 1;
}

const bagOf = (words: readonly string[]): Map<string, number> => {
    const bag = new Map<string, number>();
    for (const w of words) bag.set(w, (bag.get(w) ?? 0) + 1);
    return bag;
};

function compareSentences(source: string, rebuilt: string): { sentences: number; kept: number; missing: FactIssue[]; reworded: FactIssue[] } {
    const wanted = sentencesOf(source).filter((s) => s.words.length >= MIN_SENTENCE_WORDS && s.plain >= MIN_PLAIN_WORDS && !pointsToPage(s.text)).slice(0, MAX_SENTENCES);
    const segments = sentencesOf(rebuilt).slice(0, MAX_SENTENCES);
    // A sentence the new text split over two lines is found in the two together.
    const bags = segments.flatMap((s, i) => {
        const next = segments[i + 1];
        return next ? [bagOf(s.words), bagOf([...s.words, ...next.words])] : [bagOf(s.words)];
    });
    const missing: FactIssue[] = [];
    const reworded: FactIssue[] = [];
    let kept = 0;
    for (const sentence of wanted) {
        let best = 0;
        for (const bag of bags) {
            best = Math.max(best, containment(sentence.words, bag));
            if (best >= KEPT_OVERLAP) break;
        }
        if (best >= KEPT_OVERLAP) kept += 1;
        else (best >= REWORDED_OVERLAP ? reworded : missing).push({ kind: 'sentence', text: sentence.text });
    }
    return { sentences: wanted.length, kept, missing, reworded };
}

/** Check that `rebuilt` keeps the facts of `source`. */
export function checkFacts(sourceText: string, rebuiltText: string, opts: FactsCheckOptions = {}): FactsCheckResult {
    const maxChars = opts.maxChars && opts.maxChars > 0 ? opts.maxChars : DEFAULT_MAX_CHARS;
    const truncated = sourceText.length > maxChars || rebuiltText.length > maxChars;
    const source = sourceText.slice(0, maxChars);
    const rebuilt = rebuiltText.slice(0, maxChars);
    const placeholders = [...new Set(maskedTokensIn(rebuilt))];
    if (!source.trim()) {
        return {
            ok: placeholders.length === 0, facts: 0, kept: 0, sentences: 0, sentencesKept: 0,
            missing: [], changed: [], fewer: [], reworded: [], changedLabels: [], added: [], wordForWord: false, placeholders, sourceEmpty: true, truncated,
        };
    }
    const made = joinWrapped(rebuilt, source);
    const original = joinWrapped(source, made);
    const facts = compareFacts(original, made);
    const sentences = compareSentences(original, made);
    const labels = compareLabels(original, made, pointsToPage);
    const said = new Set(sentences.missing.map((m) => m.text.toLowerCase()));
    const missing = [...facts.missing, ...sentences.missing, ...labels.missing.filter((m) => !said.has(m.text.toLowerCase()))];
    const ok = !missing.length && !facts.changed.length && !labels.changedLabels.length && !placeholders.length;
    return {
        ok, facts: facts.facts, kept: facts.kept, sentences: sentences.sentences, sentencesKept: sentences.kept,
        missing, changed: facts.changed, fewer: facts.fewer, reworded: sentences.reworded, changedLabels: labels.changedLabels, added: labels.added,
        wordForWord: ok && !sentences.reworded.length && !labels.added.length, placeholders, sourceEmpty: false, truncated,
    };
}

const MODEL_ITEMS = 8;
const CARD_ITEMS = 20;
/** A text as it is shown: the tab between two columns read as a space, at most `n` characters. */
const clip = (raw: string, n: number): string => {
    const text = raw.split('\t').join(' ');
    return text.length > n ? `${text.slice(0, n - 1)}…` : text;
};

export interface ModelFactsCheck {
    ok: boolean;
    /** False: the text is not the source's word for word (see the lists). */
    wordForWord: boolean;
    summary: string;
    missing?: string[];
    changed?: string[];
    changedLabels?: string[];
    added?: string[];
    reworded?: string[];
    placeholders?: string[];
}

/** The check as the model reads it: one line, and the values to put right (a few of each). */
export function modelCheck(result: FactsCheckResult, sourceName: string): ModelFactsCheck {
    if (result.sourceEmpty) {
        return { ok: result.ok, wordForWord: false, summary: `${sourceName} has no readable text (a scan?), so nothing could be checked.`, ...(result.placeholders.length ? { placeholders: result.placeholders } : {}) };
    }
    const parts = [`Checked against ${sourceName}: ${result.kept} of ${result.facts} amounts, names and other facts kept`];
    if (result.sentences) parts.push(`${result.sentencesKept} of ${result.sentences} sentences kept`);
    if (result.changedLabels.length) parts.push(`${result.changedLabels.length} label${result.changedLabels.length === 1 ? '' : 's'} renamed`);
    if (result.added.length) parts.push(`${result.added.length} text${result.added.length === 1 ? '' : 's'} added`);
    parts.push(result.wordForWord ? 'word for word' : 'not word for word');
    const out: ModelFactsCheck = { ok: result.ok, wordForWord: result.wordForWord, summary: `${parts.join('; ')}.` };
    const missing = result.missing.slice(0, MODEL_ITEMS).map((m) => clip(m.text, 80));
    const changed = result.changed.slice(0, MODEL_ITEMS).map((c) => `${clip(c.text, 80)} → ${clip(c.now ?? '', 80)}`);
    const changedLabels = result.changedLabels.slice(0, MODEL_ITEMS).map((c) => `${clip(c.text, 60)} → ${clip(c.now ?? '', 60)}`);
    const added = result.added.slice(0, MODEL_ITEMS).map((a) => clip(a.text, 80));
    const reworded = result.reworded.slice(0, 3).map((r) => clip(r.text, 80));
    if (missing.length) out.missing = missing;
    if (changed.length) out.changed = changed;
    if (changedLabels.length) out.changedLabels = changedLabels;
    if (added.length) out.added = added;
    if (reworded.length) out.reworded = reworded;
    if (result.placeholders.length) out.placeholders = result.placeholders.slice(0, MODEL_ITEMS);
    return out;
}

export interface CardFactsCheck {
    ok: boolean;
    source: string;
    facts: number;
    kept: number;
    sentences: number;
    sentencesKept: number;
    missing: FactIssue[];
    changed: FactIssue[];
    fewer: FactIssue[];
    reworded: FactIssue[];
    changedLabels: FactIssue[];
    added: FactIssue[];
    wordForWord: boolean;
    /** How many of each there are in all (the lists hold at most 20). */
    counts: { missing: number; changed: number; changedLabels: number; added: number; reworded: number };
    placeholders: string[];
    sourceEmpty?: boolean;
}

/** The check as the card under the reply shows it to the person (their own values). */
export function cardCheck(result: FactsCheckResult, sourceName: string): CardFactsCheck {
    const cap = (list: FactIssue[]) => list.slice(0, CARD_ITEMS).map((i) => ({ ...i, text: clip(i.text, 200), ...(i.now ? { now: clip(i.now, 200) } : {}) }));
    return {
        ok: result.ok, source: sourceName, facts: result.facts, kept: result.kept, sentences: result.sentences, sentencesKept: result.sentencesKept,
        missing: cap(result.missing), changed: cap(result.changed), fewer: cap(result.fewer), reworded: cap(result.reworded),
        changedLabels: cap(result.changedLabels), added: cap(result.added), wordForWord: result.wordForWord,
        counts: { missing: result.missing.length, changed: result.changed.length, changedLabels: result.changedLabels.length, added: result.added.length, reworded: result.reworded.length },
        placeholders: result.placeholders.slice(0, CARD_ITEMS), ...(result.sourceEmpty ? { sourceEmpty: true } : {}),
    };
}
