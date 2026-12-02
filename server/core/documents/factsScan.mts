/**
 * The facts in a text, for the fact check of a rebuilt document (./factsCheck.mts): amounts and numbers, dates,
 * percentages, IBANs, e-mail addresses, phone numbers, postcodes, names and codes with digits, each with a key that
 * is the same however it is written (`€1975.30` and `1.975,30` are one amount, `2 december 2026` and `02-12-2026`
 * one date).
 *
 * Pure, and plain string scanning: no regular expression runs over the document text.
 */

export type FactKind = 'amount' | 'number' | 'percent' | 'date' | 'iban' | 'email' | 'phone' | 'postcode' | 'code' | 'name';

export interface Fact {
    kind: FactKind;
    /** What the fact is, whatever the notation: the same key means the same fact. */
    key: string;
    /** As it is written in the text. */
    text: string;
    /** The word before it, lower-cased: pairs an old value with its new one. */
    context: string;
}

/** One word of a text: the raw run between spaces, and its core without the punctuation around it. */
export interface Word {
    raw: string;
    core: string;
    /** Where the core starts and ends in the text, and where the raw word ends. */
    start: number;
    end: number;
    rawEnd: number;
    /** First word of a line or a sentence (a capital there is no name). */
    initial: boolean;
}

const SPACES = new Set([' ', '\t', '\n', '\r', '\f', '\v', ' ', ' ', ' ', ' ']);
const LEADING = new Set(['(', '[', '{', '"', "'", '“', '‘', '«', '„', '*', '·', '•', '–', '—']);
const TRAILING = new Set([')', ']', '}', '"', "'", '”', '’', '»', ',', ';', ':', '!', '?', '.', '*', '·', '–', '—']);
const ENDS_SENTENCE = new Set(['.', '!', '?', ':']);
const CURRENCY_SIGNS = ['€', '$', '£'];
const CURRENCY_WORDS = new Set(['eur', 'euro', 'usd', 'gbp']);
const PERCENT_WORDS = new Set(['%', 'procent', 'percent']);

const MONTHS: Record<string, number> = {
    januari: 1, january: 1, jan: 1, februari: 2, february: 2, feb: 2, maart: 3, march: 3, mrt: 3, mar: 3, april: 4, apr: 4,
    mei: 5, may: 5, juni: 6, june: 6, jun: 6, juli: 7, july: 7, jul: 7, augustus: 8, august: 8, aug: 8,
    september: 9, sep: 9, sept: 9, oktober: 10, october: 10, okt: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};

export const isDigit = (ch: string): boolean => ch >= '0' && ch <= '9';
export const isUpper = (ch: string): boolean => ch.toLowerCase() !== ch && ch.toUpperCase() === ch;
const isLetter = (ch: string): boolean => ch.toLowerCase() !== ch.toUpperCase();
const isAsciiUpper = (ch: string): boolean => ch >= 'A' && ch <= 'Z';
const allOf = (text: string, test: (ch: string) => boolean): boolean => text.length > 0 && [...text].every(test);
const digitsOf = (text: string): string => [...text].filter(isDigit).join('');
export const lettersOnly = (text: string): boolean => allOf(text, (ch) => isLetter(ch) || ch === '-' || ch === '\'' || ch === '’') && isLetter(text[0] as string);

/** The core of a raw word: the punctuation before and after it taken off. */
function coreOf(raw: string): { from: number; to: number } {
    let from = 0;
    let to = raw.length;
    while (from < to && LEADING.has(raw[from] as string)) from += 1;
    while (to > from && TRAILING.has(raw[to - 1] as string)) to -= 1;
    // "1.975,-" keeps its dash, "50%" its sign.
    if (to < raw.length && raw[to] === '-' && (raw[to - 1] === ',' || raw[to - 1] === '.')) to += 1;
    return { from, to };
}

/** Whether a raw word closes a sentence, given the word after it ("incl. btw" does not, "dagen. De" does). */
function closesSentence(raw: string, next: string | undefined): boolean {
    const last = raw[raw.length - 1] as string;
    if (!ENDS_SENTENCE.has(last)) return false;
    if (last !== '.') return true;
    if (next === undefined) return true;
    const first = next[0] as string;
    return isUpper(first) || isDigit(first) || LEADING.has(first);
}

/** The words of a text, in order. */
export function wordsOf(text: string): Word[] {
    const raws: { raw: string; at: number; newline: boolean }[] = [];
    let at = -1;
    let newline = true;
    for (let i = 0; i <= text.length; i += 1) {
        const ch = text[i];
        const space = ch === undefined || SPACES.has(ch);
        if (!space && at < 0) at = i;
        if (space && at >= 0) {
            raws.push({ raw: text.slice(at, i), at, newline });
            at = -1;
            newline = false;
        }
        if (ch === '\n') newline = true;
    }
    const words: Word[] = [];
    let sentenceStart = true;
    raws.forEach(({ raw, at: rawAt, newline: lineStart }, i) => {
        const { from, to } = coreOf(raw);
        words.push({ raw, core: raw.slice(from, to), start: rawAt + from, end: rawAt + to, rawEnd: rawAt + raw.length, initial: lineStart || sentenceStart });
        sentenceStart = closesSentence(raw, raws[i + 1]?.raw);
    });
    return words;
}

/**
 * A number as one key whatever the notation: `1.975,30`, `1,975.30`, `€1975.30` and `1975,3` are all "1975.3";
 * `1.975,-` is "1975". With one kind of separator, a single one followed by exactly three digits groups thousands.
 * Null when the text is no number.
 */
export function numberKey(raw: string): string | null {
    const text = bareNumber(raw);
    if (!text) return null;
    const decimalAt = decimalIndex(text);
    const whole = decimalAt >= 0 ? text.slice(0, decimalAt) : text;
    const fraction = decimalAt >= 0 ? text.slice(decimalAt + 1) : '';
    if (decimalAt >= 0 && !allOf(fraction, isDigit)) return null;
    const groups = whole.split(whole.includes('.') ? '.' : ',');
    if (groups.length > 1 && groups.slice(1).some((g) => g.length !== 3)) return null;
    const digits = groups.join('');
    return allOf(digits, isDigit) ? canonical(digits, fraction) : null;
}

/** The number without currency signs, a sign or a trailing ",-"; null when what is left is no digits and separators. */
function bareNumber(raw: string): string | null {
    let text = raw.trim();
    for (const sign of CURRENCY_SIGNS) {
        if (text.startsWith(sign)) text = text.slice(sign.length).trim();
        if (text.endsWith(sign)) text = text.slice(0, -sign.length).trim();
    }
    if (text.startsWith('-') || text.startsWith('+')) text = text.slice(1);
    if (text.endsWith(',-') || text.endsWith('.-')) text = text.slice(0, -2);
    const edges = !!text && isDigit(text[0] as string) && isDigit(text[text.length - 1] as string);
    return edges && [...text].every((ch) => isDigit(ch) || ch === '.' || ch === ',') ? text : null;
}

/**
 * Where the decimal separator is (-1: none). With both kinds the last one; with one kind, a single separator that
 * is not followed by exactly three digits.
 */
function decimalIndex(text: string): number {
    const lastDot = text.lastIndexOf('.');
    const lastComma = text.lastIndexOf(',');
    if (lastDot >= 0 && lastComma >= 0) return Math.max(lastDot, lastComma);
    if (lastDot < 0 && lastComma < 0) return -1;
    const at = Math.max(lastDot, lastComma);
    const single = text.indexOf(text[at] as string) === at;
    const groupsThousands = text.length - at - 1 === 3 && text.slice(0, at) !== '0';
    return single && !groupsThousands ? at : -1;
}

/** "001975" and "30" as "1975.3". */
function canonical(digits: string, fraction: string): string {
    let intPart = digits;
    while (intPart.length > 1 && intPart.startsWith('0')) intPart = intPart.slice(1);
    let frac = fraction;
    while (frac.endsWith('0')) frac = frac.slice(0, -1);
    return frac ? `${intPart}.${frac}` : intPart;
}

const pad = (n: number): string => (n < 10 ? `0${n}` : String(n));
const fullYear = (y: string): number => (y.length === 2 ? 2000 + Number(y) : Number(y));
const validDay = (d: number, m: number): boolean => m >= 1 && m <= 12 && d >= 1 && d <= 31;

/** `02-12-2026`, `2/12/26`, `2.12.2026` (day first) or `2026-12-02`, as yyyy-mm-dd; null otherwise. */
function numericDate(core: string): string | null {
    for (const sep of ['-', '/', '.']) {
        const parts = core.split(sep);
        if (parts.length !== 3 || !parts.every((p) => allOf(p, isDigit))) continue;
        const [a, b, c] = parts as [string, string, string];
        if (a.length === 4 && validDay(Number(c), Number(b))) return `${a}-${pad(Number(b))}-${pad(Number(c))}`;
        if (a.length <= 2 && b.length <= 2 && (c.length === 4 || c.length === 2)) {
            const [d, m] = Number(b) > 12 && Number(a) <= 12 ? [Number(b), Number(a)] : [Number(a), Number(b)];
            if (validDay(d, m)) return `${fullYear(c)}-${pad(m)}-${pad(d)}`;
        }
    }
    return null;
}

const monthOf = (core: string): number | undefined => {
    const lower = core.toLowerCase();
    const name = lower.endsWith('.') ? lower.slice(0, -1) : lower;
    return Object.hasOwn(MONTHS, name) ? MONTHS[name] : undefined;
};
const dayOf = (core: string): number | null => (core.length <= 2 && allOf(core, isDigit) && Number(core) >= 1 && Number(core) <= 31 ? Number(core) : null);
const yearOf = (core: string): string | null => (core.length === 4 && allOf(core, isDigit) ? core : null);

/** `2 december 2026`, `December 2, 2026`, `2 dec. 2026`: the date and how many words it took, or null. */
function wordDate(words: Word[], i: number): { key: string; take: number } | null {
    const [w0, w1, w2] = [0, 1, 2].map((d) => words[i + d]?.core ?? '') as [string, string, string];
    const dayFirst = dayOf(w0);
    const monthFirst = monthOf(w0);
    let parts: [number, number] | null = null;
    if (dayFirst !== null && monthOf(w1)) parts = [monthOf(w1) as number, dayFirst];
    else if (monthFirst && w0.length >= 3 && dayOf(w1) !== null) parts = [monthFirst, dayOf(w1) as number];
    if (!parts) return null;
    const year = yearOf(w2);
    return { key: `${year ?? '----'}-${pad(parts[0])}-${pad(parts[1])}`, take: year ? 3 : 2 };
}

const isEmail = (core: string): boolean => {
    const at = core.indexOf('@');
    if (at < 1 || at !== core.lastIndexOf('@')) return false;
    const domain = core.slice(at + 1);
    return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
};

const ibanStart = (core: string): boolean => core.length >= 4 && allOf(core.slice(0, 2), isAsciiUpper) && allOf(core.slice(2, 4), isDigit);
const alnumUpper = (core: string): boolean => allOf(core, (ch) => isAsciiUpper(ch) || isDigit(ch));

/** An IBAN, written whole or in groups of four: the key and how many words it took. */
function ibanAt(words: Word[], i: number): { key: string; take: number } | null {
    const first = (words[i]?.core ?? '').toUpperCase();
    if (!ibanStart(first) || !alnumUpper(first)) return null;
    const { key, take } = first.length === 4 ? ibanGroups(words, i, first) : { key: first, take: 1 };
    return key.length >= 15 && key.length <= 34 ? { key, take } : null;
}

/** An IBAN written in groups of four: the groups after the first, while they are upper-case letters and digits. */
function ibanGroups(words: Word[], i: number, first: string): { key: string; take: number } {
    let key = first;
    let take = 1;
    while (key.length < 34) {
        const core = words[i + take]?.core ?? '';
        if (!core || core.length > 4 || !alnumUpper(core)) break;
        key += core;
        take += 1;
    }
    return { key, take };
}

const phoneChars = (core: string): boolean => allOf(core, (ch) => isDigit(ch) || ch === '-' || ch === '(' || ch === ')' || ch === '+');

/** A phone number (`0612345678`, `06-12345678`, `+31 6 1234 5678`): the key (0 instead of +31) and its words. */
function phoneAt(words: Word[], i: number): { key: string; take: number } | null {
    const core = words[i]?.core ?? '';
    const international = core.startsWith('+');
    if (!(international || core.startsWith('0')) || !phoneChars(core)) return null;
    const max = international ? 13 : 11;
    const { digits, take } = phoneDigits(words, i, max);
    if (digits.length < 9 || digits.length > max) return null;
    return { key: localPhone(core, digits), take };
}

/** The digits of a number written in groups ("010 123 45 67"), up to `max`, and how many words they took. */
function phoneDigits(words: Word[], i: number, max: number): { digits: string; take: number } {
    let digits = digitsOf(words[i]?.core ?? '');
    let take = 1;
    while (digits.length < 10) {
        const next = words[i + take]?.core ?? '';
        if (!next || !phoneChars(next) || digits.length + digitsOf(next).length > max) break;
        digits += digitsOf(next);
        take += 1;
    }
    return { digits, take };
}

/** +31 and 0031 written as the leading 0 of a Dutch number. */
function localPhone(core: string, digits: string): string {
    if (core.startsWith('+31')) return `0${digits.slice(2)}`;
    return digits.startsWith('0031') ? `0${digits.slice(4)}` : digits;
}

/** A Dutch postcode, `2181 AB` or `2181AB`. */
function postcodeAt(words: Word[], i: number): { key: string; take: number } | null {
    const core = words[i]?.core ?? '';
    const isNumberPart = (s: string): boolean => s.length === 4 && allOf(s, isDigit) && s[0] !== '0';
    if (core.length === 6 && isNumberPart(core.slice(0, 4)) && allOf(core.slice(4), isAsciiUpper)) return { key: core, take: 1 };
    const next = words[i + 1]?.core ?? '';
    if (isNumberPart(core) && next.length === 2 && allOf(next, isAsciiUpper)) return { key: core + next, take: 2 };
    return null;
}

/** A percentage, `21%` or `21 %` or `21 procent`. */
function percentAt(words: Word[], i: number): { key: string; take: number } | null {
    const core = words[i]?.core ?? '';
    if (core.endsWith('%')) {
        const n = numberKey(core.slice(0, -1));
        return n ? { key: `${n}%`, take: 1 } : null;
    }
    const n = numberKey(core);
    const next = (words[i + 1]?.core ?? words[i + 1]?.raw ?? '').toLowerCase();
    return n && PERCENT_WORDS.has(next) ? { key: `${n}%`, take: 2 } : null;
}

const isCurrencyWord = (core: string): boolean => CURRENCY_SIGNS.includes(core) || CURRENCY_WORDS.has(core.toLowerCase());
const hasCurrencySign = (core: string): boolean => CURRENCY_SIGNS.some((s) => core.startsWith(s) || core.endsWith(s));

/** An amount or a number: a currency sign or word before or after makes it an amount. */
function amountAt(words: Word[], i: number): { kind: 'amount' | 'number'; key: string; take: number } | null {
    const core = words[i]?.core ?? '';
    if (isCurrencyWord(core)) {
        const n = numberKey(words[i + 1]?.core ?? '');
        return n ? { kind: 'amount', key: n, take: 2 } : null;
    }
    const n = numberKey(core);
    if (!n) return null;
    if (hasCurrencySign(core)) return { kind: 'amount', key: n, take: 1 };
    if (isCurrencyWord(words[i + 1]?.core ?? '')) return { kind: 'amount', key: n, take: 2 };
    // Bare single digits (a list number, a quantity of 3, "page 1 of 2") are too common to tell anything.
    const meaningful = n.includes('.') || core.length >= 2;
    return meaningful ? { kind: 'number', key: n, take: 1 } : null;
}

const hasDigit = (core: string): boolean => [...core].some(isDigit);
const hasLetter = (core: string): boolean => [...core].some(isLetter);

/** The facts of a text, in order. */
export function scanFacts(text: string): Fact[] {
    const words = wordsOf(text);
    const facts: Fact[] = [];
    let context = '';
    const add = (kind: FactKind, key: string, i: number, take: number): number => {
        const last = words[i + take - 1] as Word;
        facts.push({ kind, key, text: text.slice((words[i] as Word).start, last.end), context });
        return take;
    };
    for (let i = 0; i < words.length;) {
        const word = words[i] as Word;
        const core = word.core;
        let took = 0;
        if (!core) took = 1;
        else if (isEmail(core)) took = add('email', core.toLowerCase(), i, 1);
        else {
            const multi = ibanAt(words, i);
            const date = numericDate(core);
            const textDate = date ? null : wordDate(words, i);
            if (multi) took = add('iban', multi.key, i, multi.take);
            else if (date) took = add('date', date, i, 1);
            else if (textDate) took = add('date', textDate.key, i, textDate.take);
            else took = scanNumeric(words, i, add) || scanWord(word, i, add);
        }
        if (!took) {
            context = core.toLowerCase();
            took = 1;
        }
        i += took;
    }
    return facts;
}

type Add = (kind: FactKind, key: string, i: number, take: number) => number;

function scanNumeric(words: Word[], i: number, add: Add): number {
    const phone = phoneAt(words, i);
    if (phone) return add('phone', phone.key, i, phone.take);
    const postcode = postcodeAt(words, i);
    if (postcode) return add('postcode', postcode.key, i, postcode.take);
    const percent = percentAt(words, i);
    if (percent) return add('percent', percent.key, i, percent.take);
    const amount = amountAt(words, i);
    if (amount) return add(amount.kind, `n:${amount.key}`, i, amount.take);
    return 0;
}

function scanWord(word: Word, i: number, add: Add): number {
    const core = word.core;
    if (hasDigit(core) && hasLetter(core)) return add('code', core.toLowerCase(), i, 1);
    // A month written out is no name; "Jan" or "Mar" may well be one.
    if (!word.initial && core.length >= 2 && isUpper(core[0] as string) && lettersOnly(core) && !(core.length > 3 && monthOf(core))) {
        add('name', core.toLowerCase(), i, 1);
        // A name is a fact and a word: the next fact's context.
        return 0;
    }
    return 0;
}
