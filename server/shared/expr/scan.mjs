// @typecheck strict
/**
 * The scan functions of the expression language: pieces of a text found by plain string work,
 * written for formulas that split one column into several fields (a split formula, App Studio
 * derive rules) and short enough for a person or a model to write without a regular expression.
 *
 *   words(s, seps?)       the pieces between spaces (or between any of the characters of seps)
 *   word(s, n, seps?)     piece n, 1 is the first and -1 the last
 *   before(s, sep)        the text before the first sep, after(s, sep) the text after it
 *   between(s, a, b)      the text between the first a and the next b
 *   unit(s, u)            the number written right before a unit ("16A", "2,5 mm2", "230 V")
 *   numbers(s)            every number in the text (a comma or a dot before decimals)
 *   pick(s, words)        the label of the first word of a table that the text holds as a word
 *   pickAll(s, words)     the label of every such word
 *   hasDigit(s)           whether the text holds a digit
 *
 * NOTHING HERE BUILDS A REGULAR EXPRESSION: the separators, units and words are request text in
 * some callers, so they are compared character by character. Matching ignores upper and lower
 * case, like contains(). Pure, null-safe and deterministic like the rest of the language; every
 * name here was an "Unknown function" before, so no stored formula changes meaning.
 */
import { assertTextSize } from './limits.mjs';

/** The most items numbers() hands back (as regexAll). */
export const MAX_SCAN_ITEMS = 200;

/**
 * A value as the text a scan reads: text as it is, a number or yes/no written out, anything else
 * (nothing, a list, an object) null. Size checked.
 * @param {unknown} v
 * @returns {string | null}
 */
function textArg(v) {
    if (typeof v === 'string') { assertTextSize(v.length); return v; }
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
    if (typeof v === 'boolean') return String(v);
    return null;
}

/** @param {string | undefined} ch */
const isDigit = (ch) => ch !== undefined && ch >= '0' && ch <= '9';
/** A letter (of any script) or a digit. @param {string | undefined} ch */
const isWordChar = (ch) => ch !== undefined && (isDigit(ch) || ch.toLowerCase() !== ch.toUpperCase());
/** @param {string | undefined} ch */
const isSpace = (ch) => ch !== undefined && ch.trim() === '';

/**
 * Where `needle` first occurs in `text` from `from` on, upper and lower case alike; -1 when not.
 * A text whose lower case has another length (a few letters outside Latin) is searched as written.
 * @param {string} text @param {string} needle @param {number} from
 */
function indexCi(text, needle, from) {
    const lower = text.toLowerCase();
    const n = needle.toLowerCase();
    if (lower.length === text.length && n.length === needle.length) return lower.indexOf(n, from);
    return text.indexOf(needle, from);
}

/**
 * Where `needle` stands in `text` as a word of its own (no letter or digit glued to an end that
 * is itself a letter or digit), from `from` on; -1 when nowhere.
 * @param {string} text @param {string} needle @param {number} [from]
 */
function wordAt(text, needle, from = 0) {
    const edgeStart = isWordChar(needle[0]);
    const edgeEnd = isWordChar(needle[needle.length - 1]);
    for (let at = indexCi(text, needle, from); at >= 0; at = indexCi(text, needle, at + 1)) {
        const startOk = !edgeStart || !isWordChar(text[at - 1]);
        const endOk = !edgeEnd || !isWordChar(text[at + needle.length]);
        if (startOk && endOk) return at;
    }
    return -1;
}

/**
 * words(s, seps?): the non-empty pieces of s, cut at white space, or (with seps) at every
 * character of seps; each piece trimmed.
 * @param {unknown} s @param {unknown} [seps]
 * @returns {string[]}
 */
export function wordsOf(s, seps) {
    const text = textArg(s);
    if (text === null) return [];
    const cut = typeof seps === 'string' && seps !== '' ? new Set(seps) : null;
    /** @type {string[]} */
    const out = [];
    let piece = '';
    const flush = () => { const p = piece.trim(); if (p) out.push(p); piece = ''; };
    for (const ch of text) {
        if (cut ? cut.has(ch) : isSpace(ch)) flush();
        else piece += ch;
    }
    flush();
    return out;
}

/**
 * word(s, n, seps?): piece n of words(s, seps); 1 is the first, -1 the last. Null when there is
 * no such piece (n = 0 included).
 * @param {unknown} s @param {unknown} n @param {unknown} [seps]
 * @returns {string | null}
 */
export function wordOf(s, n, seps) {
    const k = typeof n === 'number' ? Math.trunc(n) : Number.parseInt(String(n ?? ''), 10);
    if (!Number.isFinite(k) || k === 0) return null;
    const list = wordsOf(s, seps);
    const v = list[k > 0 ? k - 1 : list.length + k];
    return v === undefined ? null : v;
}

/**
 * The first place of a non-empty `sep` in `s` (upper and lower case alike), or null.
 * @param {unknown} s @param {unknown} sep
 */
function splitAt(s, sep) {
    const text = textArg(s);
    const mark = textArg(sep);
    if (text === null || !mark) return null;
    const at = indexCi(text, mark, 0);
    return at < 0 ? null : { text, at, end: at + mark.length };
}

/**
 * before(s, sep): the text before the first sep, trimmed; null when sep does not occur.
 * @param {unknown} s @param {unknown} sep
 */
export function beforeOf(s, sep) {
    const hit = splitAt(s, sep);
    return hit ? hit.text.slice(0, hit.at).trim() : null;
}

/**
 * after(s, sep): the text after the first sep, trimmed; null when sep does not occur.
 * @param {unknown} s @param {unknown} sep
 */
export function afterOf(s, sep) {
    const hit = splitAt(s, sep);
    return hit ? hit.text.slice(hit.end).trim() : null;
}

/**
 * between(s, a, b): the text between the first a and the first b after it, trimmed; null when
 * either does not occur.
 * @param {unknown} s @param {unknown} a @param {unknown} b
 */
export function betweenOf(s, a, b) {
    const first = splitAt(s, a);
    const hit = first ? splitAt(first.text.slice(first.end), b) : null;
    return hit ? hit.text.slice(0, hit.at).trim() : null;
}

/**
 * The number that ends right before `end` in `text` (spaces between allowed), as its start and
 * value: digits with at most one comma or dot between digits. Null when there is none, or when
 * it is glued to a letter or a longer number ("M16A" and "1.216A" have no 16 before the A; the
 * x of "3x2,5mm2" may stand before it).
 * @param {string} text @param {number} end
 * @returns {number | null}
 */
function numberEndingAt(text, end) {
    let i = end;
    while (i > 0 && isSpace(text[i - 1])) i -= 1;
    if (!isDigit(text[i - 1])) return null;
    let start = i;
    let mark = false;
    while (start > 0) {
        const ch = text[start - 1];
        if (isDigit(ch)) { start -= 1; continue; }
        if (!mark && (ch === ',' || ch === '.') && isDigit(text[start - 2])) { mark = true; start -= 1; continue; }
        break;
    }
    const lead = text[start - 1];
    if (lead === '.' || lead === ',' || (isWordChar(lead) && !'xX×'.includes(String(lead)))) return null;
    const n = Number(text.slice(start, i).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
}

/**
 * The first number before `u` as a unit (no letter or digit right after it), with where it was.
 * @param {string} text @param {string} u
 * @returns {{ at: number, n: number } | null}
 */
function unitHit(text, u) {
    for (let at = indexCi(text, u, 0); at >= 0; at = indexCi(text, u, at + 1)) {
        if (isWordChar(text[at + u.length])) continue;
        const n = numberEndingAt(text, at);
        if (n !== null) return { at, n };
    }
    return null;
}

/**
 * unit(s, u): the number written right before the unit u (a text, or a list of spellings: the
 * one that comes first in s wins). "16A", "16 A", "2,5 mm2" and "3x2,5mm2" all count; a unit
 * glued to a further letter or digit does not ("16AX"). Null when there is none.
 * @param {unknown} s @param {unknown} u
 * @returns {number | null}
 */
export function unitOf(s, u) {
    const text = textArg(s);
    if (text === null) return null;
    const units = (Array.isArray(u) ? u : [u]).map(textArg).filter((x) => x !== null && x.trim() !== '');
    /** @type {{ at: number, n: number } | null} */
    let best = null;
    for (const one of units) {
        const hit = unitHit(text, /** @type {string} */ (one).trim());
        if (hit && (best === null || hit.at < best.at)) best = hit;
    }
    return best ? best.n : null;
}

/**
 * numbers(s): every number in s in order, at most MAX_SCAN_ITEMS: digits with at most one comma
 * or dot between digits ("310.04" is 310.04, "2,5" is 2.5). A minus sign is not read: in a
 * description "220-240V" is a range, not a negative number.
 * @param {unknown} s
 * @returns {number[]}
 */
export function numbersOf(s) {
    const text = textArg(s);
    /** @type {number[]} */
    const out = [];
    if (text === null) return out;
    let i = 0;
    while (i < text.length && out.length < MAX_SCAN_ITEMS) {
        if (!isDigit(text[i])) { i += 1; continue; }
        let end = i;
        while (isDigit(text[end])) end += 1;
        if ((text[end] === ',' || text[end] === '.') && isDigit(text[end + 1])) {
            end += 1;
            while (isDigit(text[end])) end += 1;
        }
        const n = Number(text.slice(i, end).replace(',', '.'));
        if (Number.isFinite(n)) out.push(n);
        i = end;
    }
    return out;
}

/**
 * The words of a pick table and their labels, in order: an object maps each word to its label,
 * a list gives the words that are their own labels.
 * @param {unknown} table
 * @returns {Array<[string, unknown]>}
 */
function pickEntries(table) {
    if (Array.isArray(table)) return table.map(textArg).filter((w) => w !== null && w.trim() !== '').map((w) => [/** @type {string} */ (w).trim(), w]);
    if (table === null || typeof table !== 'object') return [];
    return Object.keys(table).filter((k) => k.trim() !== '').map((k) => [k.trim(), /** @type {Record<string, unknown>} */ (table)[k]]);
}

/**
 * pick(s, words): the label of the first word of the table that s holds as a word of its own
 * (upper and lower case alike); null when none. pick(s, { WHITE: "white", WIT: "white" }), or a
 * list: pick(s, ["RED", "BLUE"]) gives the word as listed.
 * @param {unknown} s @param {unknown} table
 */
export function pickOf(s, table) {
    const text = textArg(s);
    if (text === null) return null;
    for (const [w, label] of pickEntries(table)) if (wordAt(text, w) >= 0) return label ?? null;
    return null;
}

/**
 * pickAll(s, words): the label of every word of the table s holds, in the table's order, each
 * label once. An empty list when none.
 * @param {unknown} s @param {unknown} table
 * @returns {unknown[]}
 */
export function pickAllOf(s, table) {
    const text = textArg(s);
    /** @type {unknown[]} */
    const out = [];
    if (text === null) return out;
    for (const [w, label] of pickEntries(table)) {
        if (label !== null && label !== undefined && !out.includes(label) && wordAt(text, w) >= 0) out.push(label);
    }
    return out;
}

/**
 * hasDigit(s): whether s holds a digit 0 to 9.
 * @param {unknown} s
 */
export function hasDigitOf(s) {
    const text = textArg(s);
    if (text === null) return false;
    for (const ch of text) if (isDigit(ch)) return true;
    return false;
}

/** The plain functions of this file, spread into FUNCTIONS (functions.mjs). */
export const SCAN_FUNCTIONS = {
    words: (/** @type {unknown} */ s, /** @type {unknown} */ seps) => wordsOf(s, seps),
    word: (/** @type {unknown} */ s, /** @type {unknown} */ n, /** @type {unknown} */ seps) => wordOf(s, n, seps),
    before: (/** @type {unknown} */ s, /** @type {unknown} */ sep) => beforeOf(s, sep),
    after: (/** @type {unknown} */ s, /** @type {unknown} */ sep) => afterOf(s, sep),
    between: (/** @type {unknown} */ s, /** @type {unknown} */ a, /** @type {unknown} */ b) => betweenOf(s, a, b),
    unit: (/** @type {unknown} */ s, /** @type {unknown} */ u) => unitOf(s, u),
    numbers: (/** @type {unknown} */ s) => numbersOf(s),
    pick: (/** @type {unknown} */ s, /** @type {unknown} */ table) => pickOf(s, table),
    pickAll: (/** @type {unknown} */ s, /** @type {unknown} */ table) => pickAllOf(s, table),
    hasDigit: (/** @type {unknown} */ s) => hasDigitOf(s),
};

/** Their doc entries. `since: 3`: names a formula could not use before (collections.mjs says why). */
export const SCAN_FUNCTION_DOCS = [
    { name: 'words', signature: 'words(text, "separators"?)', description: 'The pieces of text between spaces, or between any of the characters given — words("A/B C", "/ ") is ["A", "B", "C"]. Empty pieces are left out.', since: 3 },
    { name: 'word', signature: 'word(text, n, "separators"?)', description: 'Piece n of words(text): 1 is the first, -1 the last. Nothing when there is no such piece.', since: 3 },
    { name: 'before', signature: 'before(text, sep)', description: 'The text before the first sep (upper and lower case alike), trimmed. Nothing when sep does not occur.', since: 3 },
    { name: 'after', signature: 'after(text, sep)', description: 'The text after the first sep, trimmed. Nothing when sep does not occur.', since: 3 },
    { name: 'between', signature: 'between(text, a, b)', description: 'The text between the first a and the next b, trimmed — between("X (2P) Y", "(", ")") is "2P". Nothing when either is missing.', since: 3 },
    { name: 'unit', signature: 'unit(text, "unit" | ["spelling", …])', description: 'The number written right before a unit: unit("16A 230V", "V") is 230, unit("2,5 mm2", "mm2") is 2.5. With a list, the spelling that comes first in the text. Nothing when there is none.', since: 3 },
    { name: 'numbers', signature: 'numbers(text)', description: 'Every number in the text, in order (a comma or a dot before the decimals) — numbers("310.04 2P 16A") is [310.04, 2, 16]. At most 200.', since: 3 },
    { name: 'pick', signature: 'pick(text, { word: label, … } | [word, …])', description: 'The label of the first word of the table that the text holds as a word of its own (upper and lower case alike) — pick(value, { WHITE: "white", WIT: "white" }). A list gives the word itself. Nothing when none occurs.', since: 3 },
    { name: 'pickAll', signature: 'pickAll(text, { word: label, … } | [word, …])', description: 'The label of every word of the table the text holds, in the order of the table, each label once.', since: 3 },
    { name: 'hasDigit', signature: 'hasDigit(text)', description: 'True when the text holds a digit — a type code does, a plain word does not.', since: 3 },
];
