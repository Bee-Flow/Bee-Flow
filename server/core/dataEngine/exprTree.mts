/**
 * One closed expression language for the data engine: a tokenizer, a parser into a small tree,
 * and the SQL of that tree. A measure's row expression (`agg.expr`, "price * quantity") and its
 * calculation (`calc`, "revenue * (1 + growth)") are written in it, and the recipe steps of model
 * tables use the same parser with their own list of functions. There is no second parser.
 *
 * The grammar, in full:
 *
 *   expr     := or
 *   or       := and ( OR and )*
 *   and      := not ( AND not )*
 *   not      := NOT not | compare
 *   compare  := sum ( ( = | == | != | <> | < | <= | > | >= ) sum )?
 *   sum      := product ( ( + | - ) product )*
 *   product  := unary ( ( * | / ) unary )*
 *   unary    := - unary | atom
 *   atom     := number | 'text' | TRUE | FALSE | NULL | name | name ( args ) | ( expr )
 *             | CASE ( WHEN expr THEN expr )+ ( ELSE expr )? END
 *   name     := word ( . word )*            (a path only where the caller allows one)
 *
 * Words are case-insensitive keywords; a name keeps its case. A function is allowed only when the
 * caller lists it, with how many arguments it takes. Every tree is bounded: its length, its depth
 * and its number of nodes, so a hostile text costs a fixed amount of work.
 *
 * SQL (Postgres): a number is written as the digits the tokenizer read (nothing else can pass the
 * tokenizer); text is a bound parameter; a name is what the caller's resolver answers, so the
 * caller decides which names exist and what they read. Division is `a / NULLIF(b, 0)` on doubles:
 * dividing by zero gives an empty value, never an error, and whole numbers do not divide as whole
 * numbers.
 *
 * LAYER: core/, pure but for its bounds, which are read from the settings on every parse.
 */

import { measureLimit, MEASURE_LIMITS } from './measures/measureLimits.mts';

export type CompareOp = '=' | '<>' | '<' | '<=' | '>' | '>=';
export type ArithOp = '+' | '-' | '*' | '/';

export type ExprNode =
    | { k: 'num'; v: string }
    | { k: 'str'; v: string }
    | { k: 'bool'; v: boolean }
    | { k: 'null' }
    | { k: 'ref'; path: string[] }
    | { k: 'neg'; a: ExprNode }
    | { k: 'not'; a: ExprNode }
    | { k: 'bin'; op: ArithOp; a: ExprNode; b: ExprNode }
    | { k: 'cmp'; op: CompareOp; a: ExprNode; b: ExprNode }
    | { k: 'logic'; op: 'and' | 'or'; a: ExprNode; b: ExprNode }
    | { k: 'case'; whens: { when: ExprNode; then: ExprNode }[]; else: ExprNode | null }
    | { k: 'call'; fn: string; args: ExprNode[] };

/** A function the caller allows: how many arguments it takes. */
export type FunctionSpec = Readonly<{ min: number; max: number }>;

export interface ParseOptions {
    /** The functions a text may call, by lower-case name. */
    functions?: Readonly<Record<string, FunctionSpec>>;
    /** Text literals ('…') allowed. */
    strings?: boolean;
    /** Dotted names (a.b.c) allowed. */
    paths?: boolean;
    maxLength?: number;
    maxDepth?: number;
    maxNodes?: number;
}

export type ParseResult = { ok: true; node: ExprNode } | { ok: false; error: string };

/** The functions every numeric expression of a measure may call. */
export const NUMERIC_FUNCTIONS: Readonly<Record<string, FunctionSpec>> = Object.freeze({
    coalesce: Object.freeze({ min: 1, max: 8 }),
    abs: Object.freeze({ min: 1, max: 1 }),
    round: Object.freeze({ min: 1, max: 2 }),
    greatest: Object.freeze({ min: 1, max: 8 }),
    least: Object.freeze({ min: 1, max: 8 }),
});

/**
 * The bounds of a tree come from the measure limits (measureLimits.mts: STUDIO_MEASURE_EXPR_MAX_*),
 * each behind a hard ceiling, because they protect against a runaway parse: 0 there is the
 * ceiling, never "no bound". A caller may pass a lower bound of its own.
 */
type Bound = { max: number; words: string };
type ParserOpts = { functions: Readonly<Record<string, FunctionSpec>>; strings: boolean; paths: boolean; maxLength: Bound; maxDepth: Bound; maxNodes: Bound };

function bound(own: number | undefined, name: 'exprLength' | 'exprDepth' | 'exprNodes'): Bound {
    if (own !== undefined) return { max: own, words: String(own) };
    const max = measureLimit(name);
    return { max, words: `${max} (${MEASURE_LIMITS[name].env} on this installation)` };
}

type Token =
    | { t: 'num'; v: string; at: number }
    | { t: 'str'; v: string; at: number }
    | { t: 'word'; v: string; at: number }
    | { t: 'op'; v: string; at: number }
    | { t: 'end'; at: number };

const KEYWORDS = new Set(['and', 'or', 'not', 'case', 'when', 'then', 'else', 'end', 'true', 'false', 'null']);
const OPERATORS = ['<=', '>=', '<>', '!=', '==', '+', '-', '*', '/', '(', ')', ',', '=', '<', '>', '.'];

class ParseFail extends Error {}

const isDigit = (c: string): boolean => c >= '0' && c <= '9';
const isWordStart = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_';
const isWordPart = (c: string): boolean => isWordStart(c) || isDigit(c);

function readNumber(text: string, start: number): { v: string; end: number } {
    let i = start;
    while (i < text.length && isDigit(text[i])) i += 1;
    if (text[i] === '.' && isDigit(text[i + 1] ?? '')) {
        i += 1;
        while (i < text.length && isDigit(text[i])) i += 1;
    }
    if (i < text.length && isWordPart(text[i])) throw new ParseFail(`a number runs into a name at position ${i + 1}`);
    return { v: text.slice(start, i), end: i };
}

function readString(text: string, start: number): { v: string; end: number } {
    let out = '';
    let i = start + 1;
    for (;;) {
        if (i >= text.length) throw new ParseFail(`a text that starts at position ${start + 1} is not closed`);
        const c = text[i];
        if (c === '\'') {
            if (text[i + 1] === '\'') { out += '\''; i += 2; continue; }
            return { v: out, end: i + 1 };
        }
        out += c;
        i += 1;
    }
}

/** The tokens of `text`, or a ParseFail for a character that belongs to no token. */
function tokenize(text: string): Token[] {
    const out: Token[] = [];
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i += 1; continue; }
        if (isDigit(c)) { const n = readNumber(text, i); out.push({ t: 'num', v: n.v, at: i }); i = n.end; continue; }
        if (c === '\'') { const s = readString(text, i); out.push({ t: 'str', v: s.v, at: i }); i = s.end; continue; }
        if (isWordStart(c)) {
            let j = i + 1;
            while (j < text.length && isWordPart(text[j])) j += 1;
            out.push({ t: 'word', v: text.slice(i, j), at: i });
            i = j;
            continue;
        }
        const op = OPERATORS.find((o) => text.startsWith(o, i));
        if (!op) throw new ParseFail(`"${c}" at position ${i + 1} is not part of an expression`);
        out.push({ t: 'op', v: op, at: i });
        i += op.length;
    }
    out.push({ t: 'end', at: text.length });
    return out;
}

const COMPARE: Readonly<Record<string, CompareOp>> = Object.freeze({ '=': '=', '==': '=', '!=': '<>', '<>': '<>', '<': '<', '<=': '<=', '>': '>', '>=': '>=' });

class Parser {
    private pos = 0;
    private nodes = 0;
    private readonly tokens: Token[];
    private readonly opts: ParserOpts;

    constructor(tokens: Token[], opts: ParserOpts) {
        this.tokens = tokens;
        this.opts = opts;
    }

    private peek(): Token { return this.tokens[this.pos]; }

    private next(): Token { const tok = this.tokens[this.pos]; this.pos += 1; return tok; }

    private isWord(word: string): boolean {
        const tok = this.peek();
        return tok.t === 'word' && tok.v.toLowerCase() === word;
    }

    private isOp(op: string): boolean {
        const tok = this.peek();
        return tok.t === 'op' && tok.v === op;
    }

    private expectWord(word: string): void {
        if (!this.isWord(word)) throw new ParseFail(`${word.toUpperCase()} expected at position ${this.peek().at + 1}`);
        this.pos += 1;
    }

    private expectOp(op: string): void {
        if (!this.isOp(op)) throw new ParseFail(`"${op}" expected at position ${this.peek().at + 1}`);
        this.pos += 1;
    }

    private node<N extends ExprNode>(n: N, depth: number): N {
        this.nodes += 1;
        if (this.nodes > this.opts.maxNodes.max) throw new ParseFail(`the expression has more than ${this.opts.maxNodes.words} parts`);
        if (depth > this.opts.maxDepth.max) throw new ParseFail(`the expression nests deeper than ${this.opts.maxDepth.words} levels`);
        return n;
    }

    parseAll(): ExprNode {
        const node = this.or(0);
        if (this.peek().t !== 'end') throw new ParseFail(`unexpected "${this.describe(this.peek())}" at position ${this.peek().at + 1}`);
        return node;
    }

    private describe(tok: Token): string {
        return tok.t === 'end' ? 'end' : tok.v;
    }

    private or(d: number): ExprNode {
        let a = this.and(d + 1);
        while (this.isWord('or')) { this.pos += 1; a = this.node({ k: 'logic', op: 'or', a, b: this.and(d + 1) }, d); }
        return a;
    }

    private and(d: number): ExprNode {
        let a = this.not(d + 1);
        while (this.isWord('and')) { this.pos += 1; a = this.node({ k: 'logic', op: 'and', a, b: this.not(d + 1) }, d); }
        return a;
    }

    private not(d: number): ExprNode {
        if (this.isWord('not')) { this.pos += 1; return this.node({ k: 'not', a: this.not(d + 1) }, d); }
        return this.compare(d + 1);
    }

    private compare(d: number): ExprNode {
        const a = this.sum(d + 1);
        const tok = this.peek();
        if (tok.t === 'op' && Object.hasOwn(COMPARE, tok.v)) {
            this.pos += 1;
            return this.node({ k: 'cmp', op: COMPARE[tok.v], a, b: this.sum(d + 1) }, d);
        }
        return a;
    }

    private sum(d: number): ExprNode {
        let a = this.product(d + 1);
        while (this.isOp('+') || this.isOp('-')) {
            const op = (this.next() as { v: string }).v as ArithOp;
            a = this.node({ k: 'bin', op, a, b: this.product(d + 1) }, d);
        }
        return a;
    }

    private product(d: number): ExprNode {
        let a = this.unary(d + 1);
        while (this.isOp('*') || this.isOp('/')) {
            const op = (this.next() as { v: string }).v as ArithOp;
            a = this.node({ k: 'bin', op, a, b: this.unary(d + 1) }, d);
        }
        return a;
    }

    private unary(d: number): ExprNode {
        if (this.isOp('-')) { this.pos += 1; return this.node({ k: 'neg', a: this.unary(d + 1) }, d); }
        return this.atom(d + 1);
    }

    private atom(d: number): ExprNode {
        const tok = this.next();
        if (tok.t === 'num') return this.node({ k: 'num', v: tok.v }, d);
        if (tok.t === 'str') {
            if (!this.opts.strings) throw new ParseFail(`a text value is not allowed here (position ${tok.at + 1})`);
            return this.node({ k: 'str', v: tok.v }, d);
        }
        if (tok.t === 'op' && tok.v === '(') {
            const inner = this.or(d + 1);
            this.expectOp(')');
            return inner;
        }
        if (tok.t === 'word') return this.word(tok, d);
        throw new ParseFail(`unexpected "${this.describe(tok)}" at position ${tok.at + 1}`);
    }

    private word(tok: Token & { t: 'word' }, d: number): ExprNode {
        const lower = tok.v.toLowerCase();
        if (lower === 'true' || lower === 'false') return this.node({ k: 'bool', v: lower === 'true' }, d);
        if (lower === 'null') return this.node({ k: 'null' }, d);
        if (lower === 'case') return this.caseExpr(d);
        if (KEYWORDS.has(lower)) throw new ParseFail(`${lower.toUpperCase()} is not expected at position ${tok.at + 1}`);
        if (this.isOp('(')) return this.call(tok, d);
        const path = [tok.v];
        while (this.isOp('.')) {
            if (!this.opts.paths) throw new ParseFail(`a path (a.b) is not allowed here (position ${this.peek().at + 1})`);
            this.pos += 1;
            const part = this.next();
            if (part.t !== 'word' || KEYWORDS.has(part.v.toLowerCase())) throw new ParseFail(`a name is expected after "." at position ${part.at + 1}`);
            path.push(part.v);
        }
        return this.node({ k: 'ref', path }, d);
    }

    private call(tok: Token & { t: 'word' }, d: number): ExprNode {
        const fn = tok.v.toLowerCase();
        const spec = Object.hasOwn(this.opts.functions, fn) ? this.opts.functions[fn] : null;
        if (!spec) throw new ParseFail(`${tok.v}() is not a function here; allowed: ${Object.keys(this.opts.functions).join(', ') || 'none'}`);
        this.expectOp('(');
        const args: ExprNode[] = [];
        if (!this.isOp(')')) {
            args.push(this.or(d + 1));
            while (this.isOp(',')) { this.pos += 1; args.push(this.or(d + 1)); }
        }
        this.expectOp(')');
        if (args.length < spec.min || args.length > spec.max) {
            throw new ParseFail(`${fn}() takes ${spec.min === spec.max ? spec.min : `${spec.min} to ${spec.max}`} argument(s), not ${args.length}`);
        }
        return this.node({ k: 'call', fn, args }, d);
    }

    private caseExpr(d: number): ExprNode {
        const whens: { when: ExprNode; then: ExprNode }[] = [];
        while (this.isWord('when')) {
            this.pos += 1;
            const when = this.or(d + 1);
            this.expectWord('then');
            whens.push({ when, then: this.or(d + 1) });
        }
        if (whens.length === 0) throw new ParseFail(`CASE needs at least one WHEN at position ${this.peek().at + 1}`);
        let otherwise: ExprNode | null = null;
        if (this.isWord('else')) { this.pos += 1; otherwise = this.or(d + 1); }
        this.expectWord('end');
        return this.node({ k: 'case', whens, else: otherwise }, d);
    }
}

/** Parse `text` under the caller's options. Never throws. */
export function parseExpr(text: unknown, options: ParseOptions = {}): ParseResult {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'the expression is empty' };
    const opts = {
        functions: options.functions ?? {},
        strings: options.strings === true,
        paths: options.paths === true,
        maxLength: bound(options.maxLength, 'exprLength'),
        maxDepth: bound(options.maxDepth, 'exprDepth'),
        maxNodes: bound(options.maxNodes, 'exprNodes'),
    };
    if (text.length > opts.maxLength.max) return { ok: false, error: `the expression is longer than ${opts.maxLength.words} characters` };
    try {
        return { ok: true, node: new Parser(tokenize(text), opts).parseAll() };
    } catch (err) {
        if (err instanceof ParseFail) return { ok: false, error: err.message };
        throw err;
    }
}

/** Every child of a node, in reading order. */
export function childrenOf(node: ExprNode): ExprNode[] {
    switch (node.k) {
        case 'neg': case 'not': return [node.a];
        case 'bin': case 'cmp': case 'logic': return [node.a, node.b];
        case 'case': return [...node.whens.flatMap((w) => [w.when, w.then]), ...(node.else ? [node.else] : [])];
        case 'call': return node.args;
        default: return [];
    }
}

/** The names a tree reads (paths joined with "."), each once, in reading order. */
export function namesIn(node: ExprNode): string[] {
    const out: string[] = [];
    const walk = (n: ExprNode): void => {
        if (n.k === 'ref') { const name = n.path.join('.'); if (!out.includes(name)) out.push(name); return; }
        for (const c of childrenOf(n)) walk(c);
    };
    walk(node);
    return out;
}

// The SQL of a tree lives in exprTreeSql.mts; its names are part of this module's surface.
export { exprToSql, ExprSqlError, type SqlPart, type NameResolver } from './exprTreeSql.mts';
