/**
 * A profile of the values of one column, for the model that proposes derive rules
 * (derivePropose.mts). The prompt can hold a couple of hundred values; this counts what recurs
 * over all the values that were read (thousands), so the model sees which properties are common
 * and how the text is built:
 *
 *   - the first and the second word: how many different ones, the most frequent, and how often
 *     they hold a digit (a maker or brand first, an article code second, …);
 *   - the words that recur after the first one (a kind of product, a colour, a material);
 *   - a number with a unit right after it (16A, 230V, 25MM, 4P, 2x1.5MM2): per unit, how often
 *     and one example.
 *
 * Plain string work, no regular expression: the values may come from the request (sample rows).
 * Nothing here is logged; the profile goes into the prompt next to the sample values and nowhere
 * else.
 */

const WORD_SEPARATORS = new Set([' ', '\t', '/', ',', ';', '(', ')', '[', ']', '|', '"', '+', '=', '&', '*', ':']);
const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
const isLetter = (ch: string): boolean => ch.toLowerCase() !== ch.toUpperCase();

/** The words of a value: cut at white space and the separators above. */
export function wordsOf(value: string): string[] {
    const out: string[] = [];
    let word = '';
    for (const ch of value) {
        if (WORD_SEPARATORS.has(ch)) {
            if (word) out.push(word);
            word = '';
        } else {
            word += ch;
        }
    }
    if (word) out.push(word);
    return out;
}

const isDecimalMark = (chars: string[], at: number): boolean => (chars[at] === '.' || chars[at] === ',') && isDigit(chars[at + 1] || '');

/** Where the number at the start of `chars` ends (after an optional sign), or -1 when there is none. */
function numberEnd(chars: string[]): number {
    const from = chars[0] === '-' || chars[0] === '+' ? 1 : 0;
    let at = from;
    while (at < chars.length && (isDigit(chars[at]) || isDecimalMark(chars, at))) at += 1;
    return at === from ? -1 : at;
}

/** Letters only, one to five of them, perhaps a trailing 2 or 3 (MM2, M3): a unit, not a code. */
function isUnit(unit: string[]): boolean {
    const last = unit[unit.length - 1];
    const letters = unit.length > 1 && (last === '2' || last === '3') ? unit.slice(0, -1) : unit;
    return letters.length >= 1 && letters.length <= 5 && letters.every(isLetter);
}

/** A word that is a number with a unit right after it ("16A", "2.5MM", "230V"): the unit in upper case, else null. */
export function unitOf(word: string): string | null {
    const chars = [...word];
    const end = numberEnd(chars);
    if (end < 0) return null;
    const unit = chars.slice(end);
    return isUnit(unit) ? unit.join('').toUpperCase() : null;
}

type Count = Map<string, number>;
const bump = (m: Count, k: string): void => { m.set(k, (m.get(k) || 0) + 1); };
const top = (m: Count, n: number): Array<[string, number]> => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n);
const pct = (part: number, whole: number): string => `${whole ? Math.round((part / whole) * 100) : 0}%`;
const hasDigit = (w: string): boolean => [...w].some(isDigit);
const list = (pairs: Array<[string, number]>): string => pairs.map(([k, n]) => `${k} ${n}`).join(', ');
const isPlainWord = (w: string): boolean => !hasDigit(w) && [...w].filter(isLetter).length >= 2;

export type ProfileLimits = { firstWords?: number; words?: number; units?: number; maxWordChars?: number };

/** How often each word stands at one position, and how often it holds a digit there. */
export class Position {
    readonly words: Count = new Map();
    seen = 0;
    withDigit = 0;
    add(word: string | undefined): void {
        if (!word) return;
        this.seen += 1;
        bump(this.words, word);
        if (hasDigit(word)) this.withDigit += 1;
    }
    line(label: string, n: number): string | null {
        return this.seen ? `${label}: ${this.words.size} different; holds a digit in ${pct(this.withDigit, this.seen)}. Most frequent: ${list(top(this.words, n))}.` : null;
    }
}

/** Recurring words and units over all values, each counted once per value. */
export class Recurring {
    readonly words: Count = new Map();
    readonly units: Count = new Map();
    readonly example = new Map<string, string>();
    add(ws: string[]): void {
        const seen = new Set<string>();
        ws.forEach((w, i) => {
            const unit = unitOf(w);
            const key = unit ? `u:${unit}` : w;
            if (seen.has(key)) return;
            seen.add(key);
            if (unit) {
                bump(this.units, unit);
                if (!this.example.has(unit)) this.example.set(unit, w);
            } else if (i > 0 && isPlainWord(w)) {
                bump(this.words, w);
            }
        });
    }
}

export type ColumnStats = { first: Position; second: Position; recurring: Recurring };

/** The counts the profile is written from (also what the fixed rules are chosen by, deriveStatic.mts). */
export function columnStats(values: string[], maxChars = 40): ColumnStats {
    const first = new Position();
    const second = new Position();
    const recurring = new Recurring();
    for (const value of values) {
        const ws = wordsOf(value).map((w) => w.slice(0, maxChars).toUpperCase());
        first.add(ws[0]);
        second.add(ws[1]);
        recurring.add(ws);
    }
    return { first, second, recurring };
}

/** The profile as lines of text for the prompt; empty for no values. */
export function columnProfile(values: string[], limits: ProfileLimits = {}): string[] {
    if (!values.length) return [];
    const { first, second, recurring } = columnStats(values, limits.maxWordChars ?? 40);
    const words = top(recurring.words, limits.words ?? 60).filter(([, c]) => c >= 2);
    const units = top(recurring.units, limits.units ?? 25).filter(([, c]) => c >= 2).map(([u, c]) => `${u}: ${c} (e.g. ${recurring.example.get(u)})`);
    return [
        `Values counted: ${values.length} different values of the column.`,
        first.line('First word', limits.firstWords ?? 25),
        second.line('Second word', 10),
        words.length ? `Words that recur (in how many values): ${list(words)}.` : null,
        units.length ? `A number with a unit right after it (unit: in how many values, an example): ${units.join('; ')}.` : null,
    ].filter((line): line is string => line !== null);
}
