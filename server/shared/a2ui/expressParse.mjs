// @typecheck strict
/**
 * A2UI Express: the parser, recursive descent over expressLex.mjs's tokens, following the grammar's rules
 * (Express.g4, pinned in expressLex.mjs):
 *
 *   program     statement*                       statements need no separator: a newline is whitespace
 *   statement   (name | $path) '=' expression  |  call
 *   expression  [list] | {map} | $path | ?check ('(' args ')')? | call | name | _ | literal
 *   call        (name | @name) '(' (arg (',' arg)* ','?)? ')'      arg: name '=' expression | expression
 *   map entry   (name | "string") ':' expression
 *
 * Nesting is held to A2UI_LIMITS.jsonDepth; deeper text is refused with an error, never a stack overflow.
 * Named arguments are also accepted inside a check's parentheses (?length(min=2, message="...")).
 */

import { A2UI_LIMITS } from './limits.mjs';
import { ExpressError } from './expressLex.mjs';

/** @typedef {import('./expressLex.mjs').Token} Token */
/**
 * @typedef {{ line: number, col: number }} Pos
 * @typedef {Pos & { name: string | null, value: ExprNode }} ArgNode   name is null for a positional argument
 * @typedef {(Pos & { type: 'lit', value: string | number | boolean | null })
 *   | (Pos & { type: 'skip' })
 *   | (Pos & { type: 'var', name: string })
 *   | (Pos & { type: 'path', path: string })
 *   | (Pos & { type: 'array', items: ExprNode[] })
 *   | (Pos & { type: 'map', entries: Array<{ key: string, value: ExprNode }> })
 *   | (Pos & { type: 'call', name: string, system: boolean, args: ArgNode[] })
 *   | (Pos & { type: 'check', name: string, args: ArgNode[] })} ExprNode
 * @typedef {(Pos & { type: 'assign', name: string, value: ExprNode })
 *   | (Pos & { type: 'data', path: string, value: ExprNode })
 *   | (Pos & { type: 'expr', value: ExprNode })} Statement
 */

const LITERAL_WORDS = /** @type {Record<string, boolean | null>} */ ({ true: true, false: false, null: null });

/** @param {Token} t */
function describe(t) {
    if (t.type === 'eof') return 'the end of the text';
    if (t.type === 'string') return 'a string';
    if (t.type === 'path') return `$${t.value}`;
    return JSON.stringify(String(t.value));
}

class Parser {
    /** @param {Token[]} tokens */
    constructor(tokens) {
        this.tokens = tokens;
        this.i = 0;
        this.depth = 0;
    }

    /** @param {number} [k] */
    peek(k = 0) { return this.tokens[Math.min(this.i + k, this.tokens.length - 1)]; }

    next() { return this.tokens[Math.min(this.i++, this.tokens.length - 1)]; }

    /**
     * @param {string} ch
     * @param {number} [k]
     */
    isPunct(ch, k = 0) {
        const t = this.peek(k);
        return t.type === 'punct' && t.value === ch;
    }

    /**
     * @param {string} ch
     * @param {string} where
     */
    expect(ch, where) {
        const t = this.next();
        if (t.type !== 'punct' || t.value !== ch) throw new ExpressError(t.line, t.col, `Expected "${ch}" ${where}, found ${describe(t)}.`);
        return t;
    }

    /** @returns {Statement[]} */
    program() {
        /** @type {Statement[]} */
        const out = [];
        while (this.peek().type !== 'eof') out.push(this.statement());
        return out;
    }

    /** @returns {Statement} */
    statement() {
        const t = this.peek();
        if ((t.type === 'ident' || t.type === 'path') && this.isPunct('=', 1)) {
            this.next();
            this.next();
            if (t.type === 'ident' && (t.value === '_' || Object.prototype.hasOwnProperty.call(LITERAL_WORDS, t.value))) {
                throw new ExpressError(t.line, t.col, `"${t.value}" is reserved and cannot be assigned; choose another name.`);
            }
            const value = this.expression();
            return t.type === 'ident'
                ? { type: 'assign', name: String(t.value), value, line: t.line, col: t.col }
                : { type: 'data', path: String(t.value), value, line: t.line, col: t.col };
        }
        const value = this.expression();
        if (value.type !== 'call') {
            throw new ExpressError(t.line, t.col, 'A statement is an assignment (name = Component(...) or $/path = value) or a surface(...) / deleteSurface(...) line; this one is a lone value.');
        }
        return { type: 'expr', value, line: t.line, col: t.col };
    }

    /** @returns {ExprNode} */
    expression() {
        const t = this.peek();
        if (++this.depth > A2UI_LIMITS.jsonDepth) throw new ExpressError(t.line, t.col, `The text is nested more than ${A2UI_LIMITS.jsonDepth} levels deep.`);
        try {
            return this.primary(t);
        } finally {
            this.depth--;
        }
    }

    /**
     * @param {Token} t
     * @returns {ExprNode}
     */
    primary(t) {
        const pos = { line: t.line, col: t.col };
        if (t.type === 'punct' && t.value === '[') return { type: 'array', items: this.list('[', ']'), ...pos };
        if (t.type === 'punct' && t.value === '{') return { type: 'map', entries: this.map(), ...pos };
        this.next();
        if (t.type === 'string' || t.type === 'number') return { type: 'lit', value: t.value, ...pos };
        if (t.type === 'path') return { type: 'path', path: String(t.value), ...pos };
        if (t.type === 'check') return { type: 'check', name: String(t.value), args: this.isPunct('(') ? this.args() : [], ...pos };
        if (t.type === 'sys') {
            if (!this.isPunct('(')) throw new ExpressError(t.line, t.col, `@${t.value} is a function; call it as @${t.value}().`);
            return { type: 'call', name: `@${t.value}`, system: true, args: this.args(), ...pos };
        }
        if (t.type === 'ident') return this.named(String(t.value), pos);
        throw new ExpressError(t.line, t.col, `Expected a value (a string, number, name, Component(...), [list] or {map}), found ${describe(t)}.`);
    }

    /**
     * What a name stands for: a call, a literal word, the skip marker or a variable.
     * @param {string} name
     * @param {Pos} pos
     * @returns {ExprNode}
     */
    named(name, pos) {
        if (this.isPunct('(')) return { type: 'call', name, system: false, args: this.args(), ...pos };
        if (Object.prototype.hasOwnProperty.call(LITERAL_WORDS, name)) return { type: 'lit', value: LITERAL_WORDS[name], ...pos };
        return name === '_' ? { type: 'skip', ...pos } : { type: 'var', name, ...pos };
    }

    /**
     * `open` expression (',' expression)* ','? `close`
     * @param {string} open
     * @param {string} close
     * @returns {ExprNode[]}
     */
    list(open, close) {
        this.expect(open, 'here');
        /** @type {ExprNode[]} */
        const items = [];
        while (!this.isPunct(close)) {
            this.emptyItem(close);
            items.push(this.expression());
            if (!this.isPunct(close)) this.expect(',', `between the items of a list (or "${close}" to end it)`);
        }
        this.next();
        return items;
    }

    /**
     * A comma where an item should be.
     * @param {string} close
     */
    emptyItem(close) {
        const t = this.peek();
        if (this.isPunct(',')) throw new ExpressError(t.line, t.col, `An item is missing before this comma; remove the comma or add the item before "${close}".`);
    }

    /** @returns {Array<{ key: string, value: ExprNode }>} */
    map() {
        this.expect('{', 'here');
        /** @type {Array<{ key: string, value: ExprNode }>} */
        const entries = [];
        while (!this.isPunct('}')) {
            this.emptyItem('}');
            const k = this.next();
            if (k.type !== 'ident' && k.type !== 'string') throw new ExpressError(k.line, k.col, `A map key is a name or a "string", found ${describe(k)}.`);
            this.expect(':', `after the map key ${JSON.stringify(String(k.value))}`);
            entries.push({ key: String(k.value), value: this.expression() });
            if (!this.isPunct('}')) this.expect(',', 'between the entries of a map (or "}" to end it)');
        }
        this.next();
        return entries;
    }

    /** @returns {ArgNode[]} */
    args() {
        this.expect('(', 'here');
        /** @type {ArgNode[]} */
        const out = [];
        while (!this.isPunct(')')) {
            this.emptyItem(')');
            const t = this.peek();
            const named = t.type === 'ident' && this.isPunct('=', 1);
            if (named) {
                this.next();
                this.next();
            }
            out.push({ name: named ? String(t.value) : null, value: this.expression(), line: t.line, col: t.col });
            if (!this.isPunct(')')) this.expect(',', 'between arguments (or ")" to end the call)');
        }
        this.next();
        return out;
    }
}

/**
 * The statements of a token list; throws ExpressError on the first syntax error.
 * @param {Token[]} tokens
 * @returns {Statement[]}
 */
export function parseExpress(tokens) {
    return new Parser(tokens).program();
}
