/**
 * The words of a rebuilt document beyond its amounts and sentences (./factsCheck.mts): headings, labels and table
 * headers of the source must be there, a renamed column header or field label is a change, and text the source does
 * not have is listed as added.
 *
 *   joinWrapped(text, other)   a word the line end cut in two ("info@voltaris-" / "installatie.example",
 *                              "groepen-" / "kast") put back together, when the other text has the whole word
 *   compareLabels(src, made)   { missing, changedLabels, added }
 *
 * A text is read as units: its lines, and the cells of a line where a tab stands between columns
 * (core/documents/pdfPage.mts cellText). A label is a short unit of the source that is no sentence: at most six
 * words, no digits, not a continued line (it starts with a capital) and not a pointer to a page; "Datum:" of
 * "Datum: 24 november 2026" too.
 *
 *   missing        a label whose words are nowhere in the new text in that order
 *   changedLabels  a table header cell or a "Label:" whose new unit holds its words with words the source has not
 *                  there ("Prijs" → "Prijs excl. btw")
 *   added          a unit of the new text with a word the source does not have, or a piece of a source line that the
 *                  new text has whole elsewhere as well ("Naam en datum" next to "Voor akkoord, naam en datum:")
 *
 * Pure, plain string scanning: no regular expression over the document text.
 */
import { isDigit, wordsOf } from './factsScan.mts';

export interface LabelIssue { kind: 'text'; text: string; now?: string }
export interface LabelOutcome { missing: LabelIssue[]; changedLabels: LabelIssue[]; added: LabelIssue[] }

const MAX_LABEL_WORDS = 6;
/** A unit of the new text this long or shorter can be a renamed label. */
const MAX_RENAMED_WORDS = 8;
/** A unit longer than this is running text: it is added only when it has this many words the source has not. */
const SHORT_UNIT_WORDS = 12;
const NEW_WORDS_IN_LONG_UNIT = 3;
const MAX_ITEMS = 50;

const hasLetter = (s: string): boolean => [...s].some((ch) => ch.toLowerCase() !== ch.toUpperCase());
const hasDigit = (s: string): boolean => [...s].some(isDigit);
const isLowerStart = (s: string): boolean => { const ch = s[0] ?? ''; return ch.toLowerCase() === ch && ch.toUpperCase() !== ch; };

/** The words of a text, lower-cased, without the punctuation around them; signs and dashes on their own are left out. */
const normal = (text: string): string[] => wordsOf(text).map((w) => w.core.toLowerCase()).filter((w) => hasLetter(w) || hasDigit(w));

/** Every word of a text as it stands, lower-cased (an e-mail address is one word). */
function vocabularyOf(text: string): Set<string> {
    return new Set(normal(text));
}

/** The line with the next one joined to it when the word cut at its end is whole in `known`; null when it is not. */
function joined(line: string, nextLine: string, known: ReadonlySet<string>): string | null {
    const next = nextLine.trimStart();
    const tail = line.trimEnd().split(' ').pop()?.split('\t').pop() ?? '';
    const head = next.split(' ')[0]?.split('\t')[0] ?? '';
    if (!tail || !head || known.has(normal(tail)[0] ?? tail.toLowerCase())) return null;
    const kept = line.trimEnd();
    if (known.has(normal(tail + head)[0] ?? '')) return kept + next;
    // A hyphen the line end put in ("groepen-" / "kast"): the whole word has none.
    return tail.endsWith('-') && known.has(normal(tail.slice(0, -1) + head)[0] ?? '') ? kept.slice(0, -1) + next : null;
}

export function joinWrapped(text: string, other: string): string {
    const known = vocabularyOf(other);
    const lines = text.split('\n');
    const out: string[] = [];
    for (let i = 0; i < lines.length; i += 1) {
        let line = lines[i] as string;
        for (let next = i + 1 < lines.length ? joined(line, lines[i + 1] as string, known) : null; next !== null; next = i + 1 < lines.length ? joined(line, lines[i + 1] as string, known) : null) {
            line = next;
            i += 1;
        }
        out.push(line);
    }
    return out.join('\n');
}

interface Unit { text: string; words: string[]; key: string; cell: boolean }

function unitsOf(text: string): Unit[] {
    const out: Unit[] = [];
    for (const line of text.split('\n')) {
        const cells = line.split('\t').map((c) => c.trim()).filter(Boolean);
        for (const cell of cells) {
            const words = normal(cell);
            if (words.length) out.push({ text: cell, words, key: words.join(' '), cell: cells.length > 1 });
        }
    }
    return out;
}

interface Label { text: string; words: string[]; key: string; renameable: boolean }

/** The label a unit is, if it is one: a short heading or cell, or the part before the colon of "Datum: …". */
function labelOf(unit: Unit, pointsToPage: (t: string) => boolean): Label | null {
    if (isLowerStart(unit.text) || pointsToPage(unit.text) || !hasLetter(unit.text)) return null;
    const colon = unit.text.indexOf(':');
    if (colon > 0 && colon < unit.text.length - 1) {
        const head = unit.text.slice(0, colon + 1);
        const words = normal(head);
        return !hasDigit(head) && words.length && words.length <= MAX_LABEL_WORDS ? { text: head, words, key: words.join(' '), renameable: true } : null;
    }
    const end = unit.text[unit.text.length - 1];
    if (hasDigit(unit.text) || unit.words.length > MAX_LABEL_WORDS || end === '.' || end === ',') return null;
    return { text: unit.text, words: unit.words, key: unit.key, renameable: unit.cell || end === ':' };
}

/** Where `part` stands in `whole` word for word, or -1. */
function runAt(whole: readonly string[], part: readonly string[]): number {
    if (!part.length || part.length > whole.length) return -1;
    for (let i = 0; i + part.length <= whole.length; i += 1) {
        let j = 0;
        while (j < part.length && whole[i + j] === part[j]) j += 1;
        if (j === part.length) return i;
    }
    return -1;
}

/** The words of `whole` that are not the in-order words of `part`, or null when `part` is not in it in order. */
function extrasAround(whole: readonly string[], part: readonly string[]): string[] | null {
    const extras: string[] = [];
    let j = 0;
    for (const w of whole) {
        if (j < part.length && w === part[j]) j += 1;
        else extras.push(w);
    }
    return j === part.length ? extras : null;
}

/** Words that are whole source units one after the other (a line that merged two cells of the source) or no words at all. */
function explained(extras: readonly string[], sourceKeys: ReadonlySet<string>): boolean {
    // Numbers are the fact check's: only the words are matched to the source.
    const words = extras.filter(hasLetter);
    const can: boolean[] = Array.from({ length: words.length + 1 }, (_, i) => i === 0);
    for (let end = 1; end <= words.length; end += 1) {
        for (let start = 0; start < end && !can[end]; start += 1) can[end] = !!can[start] && sourceKeys.has(words.slice(start, end).join(' '));
    }
    return !!can[words.length];
}

/**
 * Whether the label's words stand in the new text in order where a unit starts, or after words that are whole source
 * units (a line that merged two cells): a heading the new text only has inside a sentence ("Voor akkoord, …") is gone.
 * A label wrapped over two lines is found across them.
 */
function standsInText(label: Label, made: readonly Unit[], sourceKeys: ReadonlySet<string>): boolean {
    const words: string[] = [];
    const unitStart: number[] = [];
    for (const unit of made) {
        unitStart.push(...unit.words.map(() => words.length));
        words.push(...unit.words);
    }
    for (let at = 0; at + label.words.length <= words.length; at += 1) {
        if (label.words.some((w, j) => words[at + j] !== w)) continue;
        const start = unitStart[at] ?? at;
        if (start === at || explained(words.slice(start, at), sourceKeys)) return true;
    }
    return false;
}

function labelIssues(labels: readonly Label[], made: readonly Unit[], sourceKeys: ReadonlySet<string>) {
    const madeKeys = new Set(made.map((u) => u.key));
    const missing: LabelIssue[] = [];
    const changedLabels: LabelIssue[] = [];
    for (const label of labels) {
        if (madeKeys.has(label.key)) continue;
        const renamed = label.renameable ? made.find((u) => {
            if (u.words.length > MAX_RENAMED_WORDS || sourceKeys.has(u.key) || u.text.endsWith('.')) return false;
            const extras = extrasAround(u.words, label.words);
            return !!extras && extras.length > 0 && !explained(extras, sourceKeys);
        }) : undefined;
        if (renamed) changedLabels.push({ kind: 'text', text: label.text, now: renamed.text });
        else if (!standsInText(label, made, sourceKeys)) missing.push({ kind: 'text', text: label.text });
    }
    return { missing, changedLabels };
}

/** A piece of a source line needs this many words to count as said twice (one word is said twice all the time). */
const MIN_REPEATED_WORDS = 2;

function addedUnits(made: readonly Unit[], source: readonly Unit[], labels: readonly Label[], vocabulary: ReadonlySet<string>, pointsToPage: (t: string) => boolean): LabelIssue[] {
    const sourceKeys = new Set([...source.map((u) => u.key), ...labels.map((l) => l.key)]);
    const madeKeys = new Set(made.map((u) => u.key));
    const seen = new Set<string>();
    const added: LabelIssue[] = [];
    for (const unit of made) {
        if (sourceKeys.has(unit.key) || seen.has(unit.key) || pointsToPage(unit.text)) continue;
        seen.add(unit.key);
        const fresh = unit.words.filter((w) => w.length > 1 && hasLetter(w) && !hasDigit(w) && !vocabulary.has(w));
        const short = unit.words.length <= SHORT_UNIT_WORDS;
        const isNew = short ? fresh.length > 0 : fresh.length >= NEW_WORDS_IN_LONG_UNIT;
        // A piece of a source line that the new text also has whole: the piece is said a second time.
        const repeated = short && unit.words.filter(hasLetter).length >= MIN_REPEATED_WORDS && source.some((s) => s.words.length > unit.words.length && madeKeys.has(s.key) && runAt(s.words, unit.words) >= 0);
        if (isNew || repeated) added.push({ kind: 'text', text: unit.text });
    }
    return added;
}

/** Labels of the source against the new text, and what the new text adds. Both texts already went through joinWrapped. */
export function compareLabels(source: string, rebuilt: string, pointsToPage: (t: string) => boolean): LabelOutcome {
    const sourceUnits = unitsOf(source);
    const madeUnits = unitsOf(rebuilt);
    const labels = new Map<string, Label>();
    for (const unit of sourceUnits) {
        const label = labelOf(unit, pointsToPage);
        if (label && !labels.has(label.key)) labels.set(label.key, label);
    }
    // What counts as a whole piece of the source: its units, their labels, and their words without the numbers.
    const sourceKeys = new Set([...sourceUnits.map((u) => u.key), ...labels.keys(), ...sourceUnits.map((u) => u.words.filter(hasLetter).join(' '))]);
    const { missing, changedLabels } = labelIssues([...labels.values()], madeUnits, sourceKeys);
    const added = addedUnits(madeUnits, sourceUnits, [...labels.values()], vocabularyOf(source), pointsToPage);
    return { missing: missing.slice(0, MAX_ITEMS), changedLabels: changedLabels.slice(0, MAX_ITEMS), added: added.slice(0, MAX_ITEMS) };
}
