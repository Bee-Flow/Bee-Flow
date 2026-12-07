// @typecheck strict
/**
 * A2UI: the regex dialect of the `regex` function, and its static safety check.
 *
 * The dialect is a portable subset of ECMAScript patterns, run in Unicode mode with no other flags. Allowed:
 * literals, `.`, classes with ranges and negation, `\d \D \w \W \s \S \b \B`, `\t \n \v \f \r`, `\0` (not before
 * a digit), `\xHH`, `\uHHHH`, `\u{H...}`, escaped syntax characters, `( )`, `(?: )`, `(?= )`, `(?! )`, `|` and the
 * quantifiers `* + ? {n} {n,} {n,m}` with an optional lazy `?`. Refused: backreferences, lookbehind, named groups,
 * `\p{..}`, `\cX`, octal escapes, inline flags, anything else this reader does not know.
 *
 * The safety check refuses a pattern (before anything is matched) when:
 *   1. it is longer than A2UI_LIMITS.regexLength code points;
 *   2. a quantifier with an upper bound above 1 applies to something that holds an unbounded quantifier ((a+)+);
 *   3. an unbounded quantifier applies to an alternation whose branches can start with the same character ((a|ab)*);
 *   4. two unbounded atoms with overlapping characters stand next to each other, with only zero-width or optional
 *      items between them (\d+\s*\d+).
 * These are the shapes that make a backtracking engine take exponential or polynomial time. The reader is in
 * regexParse.mjs.
 */

import { A2UI_LIMITS } from './limits.mjs';
import { codePointLength } from './util.mjs';
import { RegexReject, normalize, overlap, parseA2uiRegex } from './regexParse.mjs';

/** @typedef {import('./regexParse.mjs').Range} Range */
/** @typedef {import('./regexParse.mjs').RegexNode} RegexNode */

/** @param {RegexNode} node */
function unwrap(node) {
    let n = node;
    while (n.k === 'group') n = n.c;
    return n;
}

/**
 * @param {RegexNode} node
 * @returns {boolean}
 */
function nullable(node) {
    switch (node.k) {
        case 'empty': case 'anchor': case 'look': return true;
        case 'set': return false;
        case 'group': return nullable(node.c);
        case 'rep': return node.min === 0 || nullable(node.c);
        case 'cat': return node.items.every(nullable);
        default: return node.branches.some(nullable);
    }
}

/**
 * The characters a match of `node` can start with.
 * @param {RegexNode} node
 * @returns {Range[]}
 */
function firstChars(node) {
    switch (node.k) {
        case 'set': return node.r;
        case 'group': return firstChars(node.c);
        case 'rep': return node.max === 0 ? [] : firstChars(node.c);
        case 'alt': return normalize(node.branches.flatMap(firstChars));
        case 'cat': {
            /** @type {Range[]} */
            const acc = [];
            for (const item of node.items) {
                acc.push(...firstChars(item));
                if (!nullable(item)) break;
            }
            return normalize(acc);
        }
        default: return [];
    }
}

/**
 * Every character `node` can consume (outside lookaheads).
 * @param {RegexNode} node
 * @returns {Range[]}
 */
function allChars(node) {
    switch (node.k) {
        case 'set': return node.r;
        case 'group': return allChars(node.c);
        case 'rep': return node.max === 0 ? [] : allChars(node.c);
        case 'cat': return normalize(node.items.flatMap(allChars));
        case 'alt': return normalize(node.branches.flatMap(allChars));
        default: return [];
    }
}

/**
 * @param {RegexNode} node
 * @returns {RegexNode[]}
 */
function children(node) {
    switch (node.k) {
        case 'group': case 'look': case 'rep': return [node.c];
        case 'cat': return node.items;
        case 'alt': return node.branches;
        default: return [];
    }
}

/**
 * @param {RegexNode} node
 * @param {(n: RegexNode) => boolean} test
 * @returns {boolean}
 */
function some(node, test) {
    return test(node) || children(node).some((c) => some(c, test));
}

/** @param {RegexNode} node */
function hasUnbounded(node) {
    return some(node, (n) => n.k === 'rep' && n.max === null);
}

/** @param {RegexNode[]} branches */
function branchesOverlap(branches) {
    const sets = branches.map((b) => firstChars(unwrap(b)));
    for (let i = 0; i < sets.length; i++) {
        for (let j = i + 1; j < sets.length; j++) if (overlap(sets[i], sets[j])) return true;
    }
    return false;
}

/** @param {RegexNode[]} items */
function adjacentOverlap(items) {
    for (let i = 0; i < items.length; i++) {
        const x = unwrap(items[i]);
        if (x.k !== 'rep' || x.max !== null) continue;
        const xs = allChars(x.c);
        for (let j = i + 1; j < items.length; j++) {
            const y = unwrap(items[j]);
            if (y.k === 'rep' && y.max === null && overlap(xs, allChars(y.c))) return true;
            if (!nullable(items[j])) break;
        }
    }
    return false;
}

/**
 * The first safety rule the tree breaks, or null.
 * @param {RegexNode} tree
 * @returns {string | null}
 */
function safetyProblem(tree) {
    if (some(tree, (n) => n.k === 'rep' && (n.max === null || n.max > 1) && hasUnbounded(n.c))) {
        return 'a repeated group holds an unbounded quantifier, as in (a+)+, which can backtrack catastrophically';
    }
    if (some(tree, (n) => n.k === 'rep' && n.max === null && unwrap(n.c).k === 'alt' && branchesOverlap(/** @type {{ branches: RegexNode[] }} */ (unwrap(n.c)).branches))) {
        return 'a repeated alternation has branches that can start with the same character, as in (a|ab)*';
    }
    if (some(tree, (n) => n.k === 'cat' && adjacentOverlap(n.items))) {
        return 'two unbounded quantifiers over overlapping characters stand next to each other, as in \\d+\\s*\\d+';
    }
    return null;
}

/** @type {Map<string, string | null>} */
const verdicts = new Map();

/**
 * Why a pattern is refused (one sentence), or null when it is in the dialect and safe to run.
 * @param {unknown} pattern
 * @returns {string | null}
 */
export function checkA2uiRegex(pattern) {
    if (typeof pattern !== 'string') return 'the pattern must be a string';
    const cached = verdicts.get(pattern);
    if (cached !== undefined) return cached;
    const verdict = judge(pattern);
    if (verdicts.size >= 256) verdicts.clear();
    verdicts.set(pattern, verdict);
    return verdict;
}

/**
 * @param {string} pattern
 * @returns {string | null}
 */
function judge(pattern) {
    if (codePointLength(pattern) > A2UI_LIMITS.regexLength) return `the pattern is longer than ${A2UI_LIMITS.regexLength} characters`;
    try {
        const tree = parseA2uiRegex(pattern);
        const problem = safetyProblem(tree);
        if (problem) return problem;
        new RegExp(pattern, 'u');
        return null;
    } catch (err) {
        if (err instanceof RegexReject) return err.message;
        return 'the pattern is not a valid regular expression';
    }
}

/** @type {Map<string, RegExp>} */
const compiled = new Map();

/**
 * The compiled pattern (Unicode mode, no other flags), or null when the pattern is refused.
 * @param {string} pattern
 * @returns {RegExp | null}
 */
export function compileA2uiRegex(pattern) {
    if (checkA2uiRegex(pattern) !== null) return null;
    let re = compiled.get(pattern);
    if (!re) {
        re = new RegExp(pattern, 'u');
        if (compiled.size >= 256) compiled.clear();
        compiled.set(pattern, re);
    }
    return re;
}
