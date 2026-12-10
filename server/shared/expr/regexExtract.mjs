// @typecheck strict
/**
 * regexExtract and regexAll of the expression language, and the runners under
 * them. regexReplace cannot stand in for an extract: it hands back the whole
 * text when nothing matches, so "the number before SPD" would give the text
 * itself for a row without one. regexExtract gives null there.
 *
 * The runners (matchTest, matchGroup, matchAllGroups) take a pattern that
 * regex.mjs's compiledRegex already checked and compiled. A caller that runs
 * the same few patterns over many rows (a table's derive rules) compiles once
 * and keeps the result, instead of asking the 256-entry cache per row; the
 * patterns still only ever run here, on the engine of regexEngine.mjs.
 */
import { assertTextSize } from './limits.mjs';
import { compiledRegex } from './regex.mjs';

/** The most matches regexAll hands back. */
export const MAX_REGEX_ALL = 200;

/** @typedef {{ plain: any, global: any }} CompiledRegex */

/**
 * A value as the text a pattern runs on, size checked; null for nothing.
 * @param {unknown} text
 * @returns {string | null}
 */
function textOf(text) {
    if (text == null) return null;
    const s = typeof text === 'string' ? text : String(text); // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- only patterns compiledRegex accepted run on it (no nested or alternated repeats, no back-references), the server compiles them with RE2, and the text is capped by assertTextSize
    assertTextSize(s.length);
    return s;
}

/**
 * The part of one match a caller asked for: group n, or without a group
 * number the first group when the pattern has one, else the whole match.
 * Undefined when that group did not take part or does not exist.
 * @param {ArrayLike<string | null | undefined>} m @param {unknown} group
 * @returns {string | undefined}
 */
function pick(m, group) {
    const n = group == null || group === '' ? (m.length > 1 ? 1 : 0) : Number(group);
    if (!Number.isInteger(n) || n < 0 || n >= m.length) return undefined;
    const v = m[n];
    return v == null ? undefined : String(v);
}

/**
 * Whether the compiled pattern occurs in the text.
 * @param {CompiledRegex} re @param {unknown} text
 */
export function matchTest(re, text) {
    const s = textOf(text);
    return s === null ? false : Boolean(re.plain.test(s));
}

/**
 * The asked group of the first match, or null.
 * @param {CompiledRegex} re @param {unknown} text @param {unknown} [group]
 * @returns {string | null}
 */
export function matchGroup(re, text, group) {
    const s = textOf(text);
    if (s === null) return null;
    const m = re.plain.exec(s);
    return m ? pick(m, group) ?? null : null;
}

/**
 * The asked group of every match, in order, at most `cap` of them. A match
 * whose group did not take part is left out.
 * @param {CompiledRegex} re @param {unknown} text @param {unknown} [group] @param {number} [cap]
 * @returns {string[]}
 */
export function matchAllGroups(re, text, group, cap = MAX_REGEX_ALL) {
    const s = textOf(text);
    /** @type {string[]} */
    const out = [];
    if (s === null) return out;
    const g = re.global;
    g.lastIndex = 0;
    while (out.length < cap) {
        const m = g.exec(s);
        if (!m) break;
        const v = pick(m, group);
        if (v !== undefined) out.push(v);
        // An empty match does not move the engine on by itself.
        if (m[0] === '') {
            if (g.lastIndex >= s.length) break;
            g.lastIndex += 1;
        }
    }
    g.lastIndex = 0;
    return out;
}

/**
 * regexExtract(text, pattern, group?, flags?).
 * @param {unknown} text @param {unknown} pattern @param {unknown} [group] @param {unknown} [flags]
 */
export function regexExtractOf(text, pattern, group, flags) {
    return matchGroup(compiledRegex(pattern, flags), text, group);
}

/**
 * regexAll(text, pattern, group?, flags?).
 * @param {unknown} text @param {unknown} pattern @param {unknown} [group] @param {unknown} [flags]
 */
export function regexAllOf(text, pattern, group, flags) {
    return matchAllGroups(compiledRegex(pattern, flags), text, group);
}

/** The plain functions of this file, spread into LIST_FUNCTIONS. */
export const REGEX_EXTRACT_FUNCTIONS = {
    regexExtract: (/** @type {unknown} */ text, /** @type {unknown} */ pattern, /** @type {unknown} */ group, /** @type {unknown} */ flags) => regexExtractOf(text, pattern, group, flags),
    regexAll: (/** @type {unknown} */ text, /** @type {unknown} */ pattern, /** @type {unknown} */ group, /** @type {unknown} */ flags) => regexAllOf(text, pattern, group, flags),
};

/** Their doc entries. `since: 3`: names a formula could not use before (collections.mjs says why). */
export const REGEX_EXTRACT_DOCS = [
    { name: 'regexExtract', signature: 'regexExtract(text, "pattern", group?, "flags"?)', description: 'The part of text the regular expression finds first: group 1 (or the group number given; 0 is the whole match, also used when the pattern has no group). Nothing (null) when the pattern does not occur.', since: 3 },
    { name: 'regexAll', signature: 'regexAll(text, "pattern", group?, "flags"?)', description: 'A list with that part for every place the regular expression occurs, in order; an empty list when it does not. At most 200 items.', since: 3 },
];
