// @typecheck strict
/**
 * A2UI: the reader of the `regex` function's dialect (see regex.mjs for the dialect and the safety rules). It turns
 * a pattern into a small tree of character sets, groups, lookaheads, sequences, alternations and repeats, and throws
 * RegexReject with one plain sentence for anything outside the dialect. regex.mjs runs the safety check on the tree.
 */

/** @typedef {[number, number]} Range */
/**
 * @typedef {{ k: 'empty' } | { k: 'anchor' } | { k: 'set', r: Range[] } | { k: 'group', c: RegexNode }
 *   | { k: 'look', c: RegexNode } | { k: 'cat', items: RegexNode[] } | { k: 'alt', branches: RegexNode[] }
 *   | { k: 'rep', c: RegexNode, min: number, max: number | null }} RegexNode
 */

const MAX_CP = 0x10ffff;
const MAX_BOUND = 65535;
/** @type {Range[]} */
const DIGIT = [[0x30, 0x39]];
/** @type {Range[]} */
const WORD = [[0x30, 0x39], [0x41, 0x5a], [0x5f, 0x5f], [0x61, 0x7a]];
/** @type {Range[]} */
const SPACE = [[0x09, 0x0d], [0x20, 0x20], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a], [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000], [0xfeff, 0xfeff]];
/** @type {Range[]} */
const LINE_END = [[0x0a, 0x0a], [0x0d, 0x0d], [0x2028, 0x2029]];
const SYNTAX = new Set([...'^$\\.*+?()[]{}|/'].map((c) => c.charCodeAt(0)));
/** @type {Record<string, number>} */
const CONTROL = { t: 0x09, n: 0x0a, v: 0x0b, f: 0x0c, r: 0x0d };

/** A pattern outside the dialect; its message is the one sentence the AI reads. */
export class RegexReject extends Error {}

/**
 * Sorted, merged ranges.
 * @param {Range[]} ranges
 * @returns {Range[]}
 */
export function normalize(ranges) {
    const sorted = ranges.filter((r) => r[0] <= r[1]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    /** @type {Range[]} */
    const out = [];
    for (const r of sorted) {
        const prev = out[out.length - 1];
        if (prev && r[0] <= prev[1] + 1) prev[1] = Math.max(prev[1], r[1]);
        else out.push([r[0], r[1]]);
    }
    return out;
}

/**
 * @param {Range[]} ranges
 * @returns {Range[]}
 */
function complement(ranges) {
    /** @type {Range[]} */
    const out = [];
    let cursor = 0;
    for (const [start, end] of normalize(ranges)) {
        if (start > cursor) out.push([cursor, start - 1]);
        cursor = end + 1;
    }
    if (cursor <= MAX_CP) out.push([cursor, MAX_CP]);
    return out;
}

/**
 * @param {Range[]} a
 * @param {Range[]} b
 */
export function overlap(a, b) {
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        if (a[i][1] < b[j][0]) i++;
        else if (b[j][1] < a[i][0]) j++;
        else return true;
    }
    return false;
}

/** @type {Record<string, Range[]>} */
const CLASS_ESCAPES = { d: DIGIT, D: complement(DIGIT), w: WORD, W: complement(WORD), s: SPACE, S: complement(SPACE) };
const DOT = complement(LINE_END);

/** Reads a pattern, one code point at a time. */
class Reader {
    /** @param {number[]} cps */
    constructor(cps) {
        this.cps = cps;
        this.pos = 0;
    }

    eof() { return this.pos >= this.cps.length; }

    /** @param {number} [ahead] */
    peek(ahead = 0) { return this.cps[this.pos + ahead]; }

    next() {
        if (this.eof()) throw new RegexReject('the pattern ends too early');
        return this.cps[this.pos++];
    }

    /** @param {string} ch */
    eat(ch) {
        if (this.cps[this.pos] === ch.charCodeAt(0)) {
            this.pos++;
            return true;
        }
        return false;
    }

    /** @param {string} ch */
    is(ch) { return this.cps[this.pos] === ch.charCodeAt(0); }
}

/** @param {number | undefined} cp */
function hex(cp) {
    if (cp === undefined) return -1;
    if (cp >= 0x30 && cp <= 0x39) return cp - 0x30;
    if (cp >= 0x41 && cp <= 0x46) return cp - 0x37;
    if (cp >= 0x61 && cp <= 0x66) return cp - 0x57;
    return -1;
}

/** @param {number | undefined} cp */
function isDigit(cp) {
    return cp !== undefined && cp >= 0x30 && cp <= 0x39;
}

/**
 * @param {Reader} r
 * @param {number} digits
 */
function fixedHex(r, digits) {
    let value = 0;
    for (let i = 0; i < digits; i++) {
        const h = hex(r.peek());
        if (h < 0) throw new RegexReject('a \\x or \\u escape needs hexadecimal digits');
        r.next();
        value = value * 16 + h;
    }
    return value;
}

/** @param {Reader} r */
function unicodeEscape(r) {
    let value;
    if (r.eat('{')) {
        value = 0;
        let count = 0;
        while (!r.eof() && !r.is('}')) {
            const h = hex(r.next());
            if (h < 0) throw new RegexReject('a \\u{...} escape needs hexadecimal digits');
            value = value * 16 + h;
            count++;
            if (value > MAX_CP) throw new RegexReject('a \\u{...} escape is above U+10FFFF');
        }
        if (!count || !r.eat('}')) throw new RegexReject('a \\u{...} escape is not closed');
    } else {
        value = fixedHex(r, 4);
    }
    if (value >= 0xd800 && value <= 0xdfff) throw new RegexReject('surrogate escapes are not supported');
    return value;
}

/**
 * One escape after a backslash: a single code point, a class, or an assertion.
 * @param {Reader} r
 * @param {boolean} inClass
 * @returns {{ cp: number } | { set: Range[] } | { anchor: true }}
 */
function readEscape(r, inClass) {
    const cp = r.next();
    const ch = String.fromCodePoint(cp);
    if (ch === 'b') return inClass ? { cp: 0x08 } : { anchor: true };
    if (ch === 'B') {
        if (inClass) throw new RegexReject('\\B is not allowed inside a character class');
        return { anchor: true };
    }
    if (CLASS_ESCAPES[ch]) return { set: CLASS_ESCAPES[ch] };
    if (CONTROL[ch] !== undefined) return { cp: CONTROL[ch] };
    return { cp: codeEscape(r, cp, inClass) };
}

/**
 * The code point of a numeric, hexadecimal or identity escape.
 * @param {Reader} r
 * @param {number} cp  the character after the backslash
 * @param {boolean} inClass
 * @returns {number}
 */
function codeEscape(r, cp, inClass) {
    const ch = String.fromCodePoint(cp);
    if (ch === '0') {
        if (isDigit(r.peek())) throw new RegexReject('octal escapes are not allowed');
        return 0;
    }
    if (isDigit(cp)) throw new RegexReject('backreferences (\\1 to \\9) are not allowed');
    if (ch === 'x') return fixedHex(r, 2);
    if (ch === 'u') return unicodeEscape(r);
    if (SYNTAX.has(cp) || (inClass && ch === '-')) return cp;
    if (ch === 'k') throw new RegexReject('named backreferences (\\k<name>) are not allowed');
    if (ch === 'p' || ch === 'P') throw new RegexReject('\\p{...} and \\P{...} are not allowed');
    throw new RegexReject(`the escape \\${ch} is not allowed`);
}

/**
 * @param {Reader} r
 * @returns {{ single?: number, set: Range[] }}
 */
function classAtom(r) {
    if (r.eat('\\')) {
        const esc = readEscape(r, true);
        if ('cp' in esc) return { single: esc.cp, set: [[esc.cp, esc.cp]] };
        if ('set' in esc) return { set: esc.set };
        throw new RegexReject('assertions are not allowed inside a character class');
    }
    if (r.is('[')) throw new RegexReject('nested character classes are not allowed');
    const cp = r.next();
    return { single: cp, set: [[cp, cp]] };
}

/** @param {Reader} r */
function readClass(r) {
    const negated = r.eat('^');
    /** @type {Range[]} */
    const ranges = [];
    while (!r.eof() && !r.is(']')) {
        const a = classAtom(r);
        if (!r.is('-') || r.peek(1) === 0x5d || r.peek(1) === undefined) {
            ranges.push(...a.set);
            continue;
        }
        r.next();
        const b = classAtom(r);
        if (a.single === undefined || b.single === undefined) throw new RegexReject('a class escape cannot be the end of a range');
        if (a.single > b.single) throw new RegexReject('a character range is out of order');
        ranges.push([a.single, b.single]);
    }
    if (!r.eat(']')) throw new RegexReject('a character class is not closed');
    if (!ranges.length) throw new RegexReject('a character class is empty');
    const set = normalize(ranges);
    return /** @type {RegexNode} */ ({ k: 'set', r: negated ? complement(set) : set });
}

/** @param {Reader} r */
function readInt(r) {
    if (!isDigit(r.peek())) return null;
    let value = 0;
    while (isDigit(r.peek())) {
        value = value * 10 + (r.next() - 0x30);
        if (value > MAX_BOUND) throw new RegexReject(`a quantifier bound is above ${MAX_BOUND}`);
    }
    return value;
}

/**
 * @param {Reader} r
 * @returns {{ min: number, max: number | null }}
 */
function braceBounds(r) {
    const min = readInt(r);
    if (min === null) throw new RegexReject('a { quantifier is malformed; escape a literal { as \\{');
    if (r.eat('}')) return { min, max: min };
    if (!r.eat(',')) throw new RegexReject('a { quantifier is malformed');
    if (r.eat('}')) return { min, max: null };
    const max = readInt(r);
    if (max === null || !r.eat('}')) throw new RegexReject('a { quantifier is malformed');
    if (max < min) throw new RegexReject('a quantifier minimum is above its maximum');
    return { min, max };
}

/** @param {Reader} r */
function atQuantifier(r) {
    return r.is('*') || r.is('+') || r.is('?') || r.is('{');
}

/**
 * @param {Reader} r
 * @param {RegexNode} child
 * @returns {RegexNode}
 */
function readQuantifier(r, child) {
    const q = String.fromCodePoint(r.next());
    /** @type {{ min: number, max: number | null }} */
    let bounds;
    if (q === '*') bounds = { min: 0, max: null };
    else if (q === '+') bounds = { min: 1, max: null };
    else if (q === '?') bounds = { min: 0, max: 1 };
    else bounds = braceBounds(r);
    r.eat('?');
    if (atQuantifier(r)) throw new RegexReject('chained or possessive quantifiers are not allowed');
    return { k: 'rep', c: child, min: bounds.min, max: bounds.max };
}

/**
 * @param {Reader} r
 * @param {number} depth
 * @returns {RegexNode}
 */
function readGroup(r, depth) {
    if (!r.eat('?')) {
        const body = readDisjunction(r, depth + 1);
        if (!r.eat(')')) throw new RegexReject('a group is not closed');
        return { k: 'group', c: body };
    }
    if (r.is('<')) {
        const next = r.peek(1);
        if (next === 0x3d || next === 0x21) throw new RegexReject('lookbehind ((?<= and (?<!) is not allowed');
        throw new RegexReject('named groups ((?<name>) are not allowed');
    }
    const kind = r.is(':') ? 'group' : r.is('=') || r.is('!') ? 'look' : '';
    if (!kind) throw new RegexReject('inline flags and other (? groups are not allowed');
    r.next();
    const body = readDisjunction(r, depth + 1);
    if (!r.eat(')')) throw new RegexReject('a group is not closed');
    return kind === 'group' ? { k: 'group', c: body } : { k: 'look', c: body };
}

/**
 * @param {Reader} r
 * @param {number} depth
 * @returns {RegexNode}
 */
function readAtom(r, depth) {
    const cp = r.next();
    const ch = String.fromCodePoint(cp);
    if (ch === '^' || ch === '$') return { k: 'anchor' };
    if (ch === '.') return { k: 'set', r: DOT };
    if (ch === '[') return readClass(r);
    if (ch === '(') return readGroup(r, depth);
    if (ch === '\\') {
        const esc = readEscape(r, false);
        if ('anchor' in esc) return { k: 'anchor' };
        if ('set' in esc) return { k: 'set', r: esc.set };
        return { k: 'set', r: [[esc.cp, esc.cp]] };
    }
    if (ch === '{' || ch === '}' || ch === ']') throw new RegexReject(`escape a literal ${ch} as \\${ch}`);
    if (ch === '*' || ch === '+' || ch === '?') throw new RegexReject(`${ch} has nothing to repeat`);
    return { k: 'set', r: [[cp, cp]] };
}

/**
 * @param {Reader} r
 * @param {number} depth
 * @returns {RegexNode}
 */
function readAlternative(r, depth) {
    /** @type {RegexNode[]} */
    const items = [];
    while (!r.eof() && !r.is('|') && !r.is(')')) {
        const atom = readAtom(r, depth);
        if (!atQuantifier(r)) {
            items.push(atom);
            continue;
        }
        if (atom.k === 'anchor' || atom.k === 'look') throw new RegexReject('an assertion cannot be repeated');
        items.push(readQuantifier(r, atom));
    }
    if (!items.length) return { k: 'empty' };
    return items.length === 1 ? items[0] : { k: 'cat', items };
}

/**
 * @param {Reader} r
 * @param {number} depth
 * @returns {RegexNode}
 */
function readDisjunction(r, depth) {
    if (depth > 50) throw new RegexReject('groups are nested too deeply');
    const branches = [readAlternative(r, depth)];
    while (r.eat('|')) branches.push(readAlternative(r, depth));
    return branches.length === 1 ? branches[0] : { k: 'alt', branches };
}

/**
 * @param {string} pattern
 * @returns {number[]}
 */
function codePoints(pattern) {
    /** @type {number[]} */
    const out = [];
    for (const ch of pattern) {
        const cp = /** @type {number} */ (ch.codePointAt(0));
        if (cp >= 0xd800 && cp <= 0xdfff) throw new RegexReject('the pattern holds a lone surrogate');
        out.push(cp);
    }
    return out;
}

/**
 * The tree of a pattern in the dialect; throws RegexReject when it is not one.
 * @param {string} pattern
 * @returns {RegexNode}
 */
export function parseA2uiRegex(pattern) {
    const r = new Reader(codePoints(pattern));
    const tree = readDisjunction(r, 0);
    if (!r.eof()) throw new RegexReject('the pattern has an unmatched )');
    return tree;
}
