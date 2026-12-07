// @typecheck strict
/**
 * A2UI: the `${...}` template language of `formatString`.
 *
 *   "Hello ${/user/name}"                       absolute path
 *   "${firstName}"                              relative path (inside a template item)
 *   "${formatDate(value:${/when}, format:'d MMM')}"   a function call with named arguments
 *   "#${@index(offset:1)}"                      the system function @index
 *   "\${"                                       a literal `${`
 *
 * Inside `${...}`: a string in '...' or "...", a number, true, false, null (an empty string), a path, a call
 * `name(arg: expression, ...)`, or another `${...}`. The parts come back in the protocol's own JSON form
 * (`{"@path": p}`, `{"@call": name, "args": {...}}`), so the validator and the evaluator treat them like any other
 * dynamic value.
 */

const MAX_TEMPLATE_LENGTH = 10000;
const MAX_PARTS = 1000;
const MAX_DEPTH = 32;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const ID_START = /[\p{XID_Start}_]/u;
const ID_CONTINUE = /\p{XID_Continue}/u;

/** @typedef {string | number | boolean | { '@path': string } | { '@call': string, args: Record<string, unknown> }} TemplatePart */

class TemplateError extends Error {}

/** A cursor over the template text. */
class Cursor {
    /** @param {string} text */
    constructor(text) {
        this.text = text;
        this.pos = 0;
    }

    end() { return this.pos >= this.text.length; }

    /** @param {number} [ahead] */
    peek(ahead = 0) { return this.text[this.pos + ahead] ?? ''; }

    /** @param {string} s */
    at(s) { return this.text.startsWith(s, this.pos); }

    skipSpace() {
        while (!this.end() && /\s/.test(this.peek())) this.pos++;
    }
}

/**
 * The parts of a formatString template, or the one-sentence reason it cannot be read.
 * @param {string} template
 * @returns {{ parts: TemplatePart[], error: string | null }}
 */
export function parseTemplate(template) {
    if (template.length > MAX_TEMPLATE_LENGTH) return { parts: [], error: `the template is longer than ${MAX_TEMPLATE_LENGTH} characters` };
    try {
        return { parts: readTemplate(template, 0), error: null };
    } catch (err) {
        return { parts: [], error: err instanceof TemplateError ? err.message : 'the template cannot be read' };
    }
}

/**
 * @param {string} template
 * @param {number} depth
 * @returns {TemplatePart[]}
 */
function readTemplate(template, depth) {
    if (depth > MAX_DEPTH) throw new TemplateError('the template nests ${...} too deeply');
    if (!template.includes('${')) return template ? [template] : [];
    /** @type {TemplatePart[]} */
    const parts = [];
    const c = new Cursor(template);
    let literal = '';
    while (!c.end()) {
        if (parts.length >= MAX_PARTS) throw new TemplateError('the template has too many parts');
        if (c.at('\\${')) {
            literal += '${';
            c.pos += 3;
        } else if (c.at('${')) {
            if (literal) parts.push(literal);
            literal = '';
            c.pos += 2;
            parts.push(readExpression(blockContent(c), depth + 1));
        } else {
            literal += c.peek();
            c.pos++;
        }
    }
    if (literal) parts.push(literal);
    return parts;
}

/**
 * The text up to the `}` that closes a `${`, braces and quotes counted.
 * @param {Cursor} c
 */
function blockContent(c) {
    const start = c.pos;
    let balance = 1;
    while (!c.end()) {
        const ch = c.peek();
        c.pos++;
        if (ch === '{') balance++;
        else if (ch === '}' && --balance === 0) return c.text.slice(start, c.pos - 1);
        else if (ch === "'" || ch === '"') skipQuoted(c, ch);
    }
    throw new TemplateError("a ${ is not closed with }");
}

/**
 * @param {Cursor} c
 * @param {string} quote
 */
function skipQuoted(c, quote) {
    while (!c.end()) {
        const ch = c.peek();
        c.pos++;
        if (ch === '\\') c.pos++;
        else if (ch === quote) return;
    }
}

/**
 * One whole expression (the inside of `${...}`).
 * @param {string} text
 * @param {number} depth
 * @returns {TemplatePart}
 */
function readExpression(text, depth) {
    const c = new Cursor(text.trim());
    if (c.end()) return '';
    const value = readValue(c, depth);
    c.skipSpace();
    if (!c.end()) throw new TemplateError(`unexpected text '${c.text.slice(c.pos, c.pos + 20)}' in \${${text}}`);
    return value;
}

/**
 * @param {Cursor} c
 * @param {number} depth
 * @returns {TemplatePart}
 */
function readValue(c, depth) {
    if (depth > MAX_DEPTH) throw new TemplateError('the template nests too deeply');
    c.skipSpace();
    if (c.at('${')) {
        c.pos += 2;
        return readExpression(blockContent(c), depth + 1);
    }
    const ch = c.peek();
    if (ch === "'" || ch === '"') return readString(c);
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- one-character classes tested against one character: linear
    if (/[+\-.\d]/.test(ch) && /[\d.]/.test(ch === '+' || ch === '-' ? c.peek(1) : ch)) return readNumber(c);
    for (const [word, value] of /** @type {Array<[string, TemplatePart]>} */ ([['true', true], ['false', false], ['null', '']])) {
        // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- a single \p{XID_Continue} class against one character: linear
        if (c.at(word) && !ID_CONTINUE.test(c.peek(word.length))) {
            c.pos += word.length;
            return value;
        }
    }
    const token = readToken(c);
    c.skipSpace();
    if (c.peek() === '(') return readCall(c, token, depth);
    if (!token) throw new TemplateError(`unexpected '${ch}' in a \${...} expression`);
    if (token.startsWith('@')) throw new TemplateError(`${token} is a function: write ${token}()`);
    return { '@path': token };
}

/** @param {Cursor} c */
function readString(c) {
    const quote = c.peek();
    c.pos++;
    let out = '';
    while (!c.end()) {
        const ch = c.peek();
        c.pos++;
        if (ch === quote) return out;
        if (ch === '\\') {
            const next = c.peek();
            c.pos++;
            out += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next;
        } else {
            out += ch;
        }
    }
    throw new TemplateError(`a string starting with ${quote} is not closed`);
}

/** @param {Cursor} c */
function readNumber(c) {
    const start = c.pos;
    if (c.peek() === '+' || c.peek() === '-') c.pos++;
    while (/[\d.]/.test(c.peek())) c.pos++;
    if (c.peek() === 'e' || c.peek() === 'E') {
        c.pos++;
        if (c.peek() === '+' || c.peek() === '-') c.pos++;
        while (/\d/.test(c.peek())) c.pos++;
    }
    const text = c.text.slice(start, c.pos);
    const value = Number(text);
    if (!NUMBER.test(text) || !Number.isFinite(value)) throw new TemplateError(`'${text}' is not a number`);
    return value;
}

/**
 * A path or a function name: `@` and a name, or path characters (identifier characters, `/`, `.`, `-`, `~`).
 * @param {Cursor} c
 */
function readToken(c) {
    const start = c.pos;
    if (c.peek() === '@') c.pos++;
    while (!c.end()) {
        const ch = c.peek();
        if (ID_CONTINUE.test(ch) || ch === '/' || ch === '.' || ch === '-' || ch === '~') c.pos += ch.length;
        else break;
    }
    return c.text.slice(start, c.pos);
}

/**
 * `name(arg: value, ...)`.
 * @param {Cursor} c
 * @param {string} name
 * @param {number} depth
 * @returns {TemplatePart}
 */
function readCall(c, name, depth) {
    const bare = name.startsWith('@') ? name.slice(1) : name;
    if (!bare || !ID_START.test(bare[0]) || /[/.\-~]/.test(bare)) throw new TemplateError(`'${name}' is not a function name`);
    c.pos++;
    /** @type {Record<string, unknown>} */
    const args = {};
    c.skipSpace();
    while (!c.end() && c.peek() !== ')') {
        const argName = readToken(c);
        c.skipSpace();
        if (!argName || !ID_START.test(argName[0]) || /[@/.\-~]/.test(argName)) throw new TemplateError(`${name}(...) needs named arguments, as in ${name}(value: ...)`);
        if (c.peek() !== ':') throw new TemplateError(`write ${argName}: before the value in ${name}(...)`);
        c.pos++;
        Object.defineProperty(args, argName, { value: readValue(c, depth + 1), enumerable: true, writable: true, configurable: true });
        c.skipSpace();
        if (c.peek() === ',') {
            c.pos++;
            c.skipSpace();
        }
    }
    if (c.peek() !== ')') throw new TemplateError(`${name}( is not closed with )`);
    c.pos++;
    return { '@call': name, args };
}
