// @typecheck strict
/**
 * A2UI Express: the tokenizer, hand-written (no regular expression ever runs over the text, only single-character
 * class tests), so its time is linear in the input.
 *
 * Lexical rules follow the Express grammar (specification/inference_formats/express/Express.g4 in
 * github.com/a2ui-project/a2ui, pinned at commit aaf3b14ece0688a1818bd968cf2991ed85899d8e, 2026-12-05):
 *   identifiers   UAX #31 (XID_Start or _, then XID_Continue)          true false null _ are read by the parser
 *   @name         a system function (@index)                           ?name   a check
 *   $path         '$' then letters, digits, _ and /                     ($/a/b absolute, $a relative, $ the item)
 *   strings       "..." and """...""" with \n \t \r \\ \" \/ \uXXXX escapes (an unknown escape keeps its backslash,
 *                 so "\d" and "\${" survive), raw r"..." and r"""...""" without escapes; newlines allowed
 *   numbers       [+-]? (digits ('.' digits*)? | '.' digits) ([eE] [+-]? digits)?, finite
 *   punctuation   ( ) [ ] { } , = :
 *   skipped       whitespace, ';', # // and -- comments to the end of the line, /* ... *\/ comments
 * Every token carries its 1-based line and column (in code points).
 */

const HEX_DIGITS = '0123456789abcdefABCDEF';

/** @typedef {'ident' | 'sys' | 'check' | 'path' | 'string' | 'number' | 'punct' | 'eof'} TokenType */
/** @typedef {{ type: TokenType, value: string | number, line: number, col: number }} Token */
/** @typedef {{ line: number, col: number, message: string }} ExpressSyntaxError */

const ID_START = /[\p{XID_Start}_]/u;
const ID_CONTINUE = /\p{XID_Continue}/u;
const PUNCT = '()[]{},=:';
const ESCAPES = /** @type {Record<string, string>} */ ({ n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', '/': '/' });

/** An error at a position; the tokenizer and the parser throw it, compileA2uiExpress reports it. */
export class ExpressError extends Error {
    /**
     * @param {number} line
     * @param {number} col
     * @param {string} message
     */
    constructor(line, col, message) {
        super(message);
        this.line = line;
        this.col = col;
    }
}

/** @param {string} ch */
const isDigit = (ch) => ch >= '0' && ch <= '9';
/** @param {string} ch */
const isAsciiLetter = (ch) => (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
/** @param {string} ch */
const isIdStart = (ch) => isAsciiLetter(ch) || ch === '_' || (ch > '\x7f' && ID_START.test(ch));
/** @param {string} ch */
const isIdContinue = (ch) => isAsciiLetter(ch) || isDigit(ch) || ch === '_' || (ch > '\x7f' && ID_CONTINUE.test(ch));
/** @param {string} ch */
const isPathChar = (ch) => isAsciiLetter(ch) || isDigit(ch) || ch === '_' || ch === '/';

/** A cursor over the code points of the text, counting lines and columns. */
class Cursor {
    /** @param {string} text */
    constructor(text) {
        this.chars = Array.from(text);
        this.i = 0;
        this.line = 1;
        this.col = 1;
    }

    /** @param {number} [k] */
    peek(k = 0) { return this.chars[this.i + k] ?? ''; }

    next() {
        const ch = this.chars[this.i++] ?? '';
        if (ch === '\n') { this.line++; this.col = 1; } else this.col++;
        return ch;
    }

    /** @param {string} s */
    startsWith(s) {
        for (let k = 0; k < s.length; k++) if (this.chars[this.i + k] !== s[k]) return false;
        return true;
    }

    get done() { return this.i >= this.chars.length; }
}

/**
 * The tokens of an Express text, ending with an `eof` token.
 * @param {string} text
 * @param {number} maxTokens
 * @returns {Token[]}
 */
export function tokenize(text, maxTokens) {
    const cur = new Cursor(text);
    /** @type {Token[]} */
    const tokens = [];
    for (;;) {
        skipBlank(cur);
        const line = cur.line;
        const col = cur.col;
        if (cur.done) {
            tokens.push({ type: 'eof', value: '', line, col });
            return tokens;
        }
        if (tokens.length >= maxTokens) throw new ExpressError(line, col, `The text has more than ${maxTokens} tokens; send a smaller interface.`);
        tokens.push({ ...readToken(cur), line, col });
    }
}

/** @param {Cursor} cur */
function skipBlank(cur) {
    for (;;) {
        const ch = cur.peek();
        if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === ';' || ch === '﻿') cur.next();
        else if (ch === '#' || cur.startsWith('//') || cur.startsWith('--')) while (!cur.done && cur.peek() !== '\n') cur.next();
        else if (cur.startsWith('/*')) skipBlockComment(cur);
        else return;
    }
}

/** @param {Cursor} cur */
function skipBlockComment(cur) {
    const line = cur.line;
    const col = cur.col;
    cur.next();
    cur.next();
    while (!cur.startsWith('*/')) {
        if (cur.done) throw new ExpressError(line, col, 'This /* comment is not closed; end it with */.');
        cur.next();
    }
    cur.next();
    cur.next();
}

/**
 * @param {Cursor} cur
 * @returns {{ type: TokenType, value: string | number }}
 */
function readToken(cur) {
    const ch = cur.peek();
    const literal = readLiteral(cur, ch);
    if (literal) return literal;
    if (ch === '$') {
        cur.next();
        let path = '';
        while (isPathChar(cur.peek())) path += cur.next();
        return { type: 'path', value: path };
    }
    if (ch === '@' || ch === '?') {
        cur.next();
        if (!isIdStart(cur.peek())) throw new ExpressError(cur.line, cur.col, `"${ch}" must be followed by a name, as in ${ch === '@' ? '@index()' : '?required'}.`);
        return { type: ch === '@' ? 'sys' : 'check', value: readIdentifier(cur) };
    }
    if (isIdStart(ch)) return { type: 'ident', value: readIdentifier(cur) };
    if (PUNCT.includes(ch)) return { type: 'punct', value: cur.next() };
    const hint = ch === "'" ? ' Strings use double quotes: "text".' : '';
    throw new ExpressError(cur.line, cur.col, `Unexpected character ${JSON.stringify(ch)}.${hint}`);
}

/**
 * A string or a number token starting at `ch`, or null.
 * @param {Cursor} cur
 * @param {string} ch
 * @returns {{ type: TokenType, value: string | number } | null}
 */
function readLiteral(cur, ch) {
    if ((ch === 'r' || ch === 'R') && cur.peek(1) === '"') {
        cur.next();
        return { type: 'string', value: readString(cur, true) };
    }
    if (ch === '"') return { type: 'string', value: readString(cur, false) };
    if (isDigit(ch) || ((ch === '.' || ch === '+' || ch === '-') && startsNumber(cur))) return { type: 'number', value: readNumber(cur) };
    return null;
}

/** @param {Cursor} cur */
function readIdentifier(cur) {
    let name = cur.next();
    while (isIdContinue(cur.peek())) name += cur.next();
    return name;
}

/** @param {Cursor} cur */
function startsNumber(cur) {
    const a = cur.peek();
    const b = cur.peek(1);
    if (a === '.') return isDigit(b);
    return isDigit(b) || (b === '.' && isDigit(cur.peek(2)));
}

/** @param {Cursor} cur */
function readNumber(cur) {
    const line = cur.line;
    const col = cur.col;
    let text = '';
    if (cur.peek() === '+' || cur.peek() === '-') text += cur.next();
    while (isDigit(cur.peek())) text += cur.next();
    if (cur.peek() === '.') {
        text += cur.next();
        while (isDigit(cur.peek())) text += cur.next();
    }
    if (cur.peek() === 'e' || cur.peek() === 'E') {
        text += cur.next();
        if (cur.peek() === '+' || cur.peek() === '-') text += cur.next();
        if (!isDigit(cur.peek())) throw new ExpressError(line, col, `The number ${text} has an exponent without digits; write it as 1e-7 or 2.5E+3.`);
        while (isDigit(cur.peek())) text += cur.next();
    }
    const value = Number(text.startsWith('+') ? text.slice(1) : text);
    if (!Number.isFinite(value)) throw new ExpressError(line, col, `The number ${text} is out of range.`);
    return value;
}

/**
 * A string after its opening `"` (and after `r` for a raw one).
 * @param {Cursor} cur
 * @param {boolean} raw
 */
function readString(cur, raw) {
    const line = cur.line;
    const col = cur.col;
    const triple = cur.startsWith('"""');
    const close = triple ? '"""' : '"';
    for (let k = 0; k < close.length; k++) cur.next();
    let out = '';
    while (!cur.startsWith(close)) {
        if (cur.done) throw new ExpressError(line, col, `This string is not closed; end it with ${close}.`);
        const ch = cur.next();
        if (ch !== '\\' || raw) {
            out += ch;
            continue;
        }
        out += readEscape(cur, line, col);
    }
    for (let k = 0; k < close.length; k++) cur.next();
    return out;
}

/**
 * The character(s) an escape after `\` stands for.
 * @param {Cursor} cur
 * @param {number} line
 * @param {number} col
 */
function readEscape(cur, line, col) {
    if (cur.done) throw new ExpressError(line, col, 'This string is not closed; end it with ".');
    const esc = cur.next();
    if (Object.prototype.hasOwnProperty.call(ESCAPES, esc)) return ESCAPES[esc];
    if (esc === 'u') {
        let hex = '';
        for (let k = 0; k < 4 && HEX_DIGITS.includes(cur.peek() || ' '); k++) hex += cur.next();
        if (hex.length === 4) return String.fromCharCode(parseInt(hex, 16));
        return `\\u${hex}`;
    }
    return `\\${esc}`;
}
