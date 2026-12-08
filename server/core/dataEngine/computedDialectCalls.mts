/**
 * The SQLite idioms of a stored computed expression that are calls or keywords,
 * rewritten for Postgres by reading the expression as tokens
 * (dataModel/computedExprGuard.js): a call is found by its name and its matching
 * parenthesis, its arguments are split at the commas of its own level, and a
 * name inside a string literal is never touched. computedDialect.js runs this
 * after its two text rewrites.
 *
 *   ifnull(a, b)     coalesce(a, b)
 *   iif(c, a, b)     (CASE WHEN c THEN a ELSE b END)        iif(c, a): no ELSE
 *   instr(a, b)      strpos((a)::text, (b)::text)           same argument order, 1-based, 0 when absent
 *   min(a, b, …)     least(…), NULL when any argument is NULL (SQLite's rule; least alone skips NULLs)
 *   max(a, b, …)     greatest(…), the same way
 *   a LIKE b         a ILIKE b                              SQLite's LIKE ignores case
 *   CAST(x AS REAL)  CAST(x AS NUMERIC)                     the type a number field has on Postgres
 *   x COLLATE BINARY x COLLATE "C"                          byte order
 *   a = b COLLATE NOCASE   lower(a) = lower(b)              any comparison of two values that is a
 *                                                           condition on its own; the collation may
 *                                                           stand on either side
 *
 * Everything else is left as it is. A SQLite-only function without a Postgres
 * form (sqliteOnlyFunctions) stays in the text and Postgres refuses it.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

interface Token { kind: 'string' | 'number' | 'word' | 'quoted' | 'op'; text: string; at: number; end: number }

const { tokenize } = nodeRequire('./dataModel/computedExprGuard.js') as {
    tokenize: (expr: string) => { tokens: Token[] } | { error: string };
};

type Rule = (args: string[]) => string | null;

function nullWhenAnyNull(fn: string, args: string[]): string | null {
    if (args.length < 2) return null;
    return `(CASE WHEN ${args.map((a) => `(${a}) IS NULL`).join(' OR ')} THEN NULL ELSE ${fn}(${args.join(', ')}) END)`;
}

const RULES: Record<string, Rule> = {
    ifnull: (args) => (args.length ? `coalesce(${args.join(', ')})` : null),
    iif: (args) => {
        if (args.length === 3) return `(CASE WHEN ${args[0]} THEN ${args[1]} ELSE ${args[2]} END)`;
        if (args.length === 2) return `(CASE WHEN ${args[0]} THEN ${args[1]} END)`;
        return null;
    },
    instr: (args) => (args.length === 2 ? `strpos((${args[0]})::text, (${args[1]})::text)` : null),
    min: (args) => nullWhenAnyNull('least', args),
    max: (args) => nullWhenAnyNull('greatest', args),
};

/** Functions the guard allows that only SQLite has and that have no Postgres form here. */
const SQLITE_ONLY = new Set(['strftime', 'julianday', 'unixepoch', 'printf', 'hex', 'quote', 'typeof', 'datetime']);

const isOp = (t: Token | undefined, text: string): boolean => !!t && t.kind === 'op' && t.text === text;

/** The index of the parenthesis that closes the one at `open`, or -1. */
function closingParen(tokens: Token[], open: number, hi: number): number {
    let depth = 0;
    for (let k = open; k < hi; k += 1) {
        if (isOp(tokens[k], '(')) depth += 1;
        else if (isOp(tokens[k], ')')) {
            depth -= 1;
            if (depth === 0) return k;
        }
    }
    return -1;
}

/** The token ranges of the arguments between an opening parenthesis and its close. */
function argRanges(tokens: Token[], open: number, close: number): Array<[number, number]> {
    if (close === open + 1) return [];
    const out: Array<[number, number]> = [];
    let depth = 0;
    let start = open + 1;
    for (let k = open + 1; k < close; k += 1) {
        if (isOp(tokens[k], '(')) depth += 1;
        else if (isOp(tokens[k], ')')) depth -= 1;
        else if (depth === 0 && isOp(tokens[k], ',')) {
            out.push([start, k]);
            start = k + 1;
        }
    }
    out.push([start, close]);
    return out;
}

const isWord = (t: Token | undefined, upper: string): boolean => !!t && t.kind === 'word' && t.text.toUpperCase() === upper;
const isOneOf = (t: Token | undefined, words: Set<string>): boolean => !!t && t.kind === 'word' && words.has(t.text.toUpperCase());

/** Words that are part of the grammar, never a value. */
const NOT_A_VALUE = new Set(['CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'AND', 'OR', 'NOT', 'IS', 'IN', 'LIKE', 'GLOB', 'BETWEEN', 'ESCAPE', 'AS', 'COLLATE', 'NOCASE', 'BINARY']);
const COMPARISONS = new Set(['=', '<>', '!=', '<', '<=', '>', '>=']);
/** What may stand right before, and right after, a comparison that is a condition on its own. */
const BEFORE_CONDITION = new Set(['AND', 'OR', 'NOT', 'WHEN', 'THEN', 'ELSE']);
const AFTER_CONDITION = new Set(['AND', 'OR', 'THEN', 'ELSE', 'END', 'WHEN']);
const startsCondition = (before: Token | undefined): boolean => isOp(before, '(') || isOp(before, ',') || isOneOf(before, BEFORE_CONDITION);
const endsCondition = (after: Token | undefined): boolean => isOp(after, ')') || isOp(after, ',') || isOneOf(after, AFTER_CONDITION);

/**
 * Where the value that starts at token `k` ends (exclusive), or -1: a column, a
 * literal, a call or a parenthesised expression. Not an expression with operators.
 */
function valueEnd(tokens: Token[], k: number, hi: number): number {
    const t = tokens[k];
    if (k >= hi || !t) return -1;
    const open = isOp(t, '(') ? k : t.kind === 'word' && k + 1 < hi && isOp(tokens[k + 1], '(') ? k + 1 : -1;
    if (open >= 0) {
        const close = closingParen(tokens, open, hi);
        return close < 0 ? -1 : close + 1;
    }
    if (t.kind === 'op' || isOneOf(t, NOT_A_VALUE)) return -1;
    return k + 1;
}

const isNocase = (tokens: Token[], k: number, hi: number): boolean => k + 1 < hi && isWord(tokens[k], 'COLLATE') && isWord(tokens[k + 1], 'NOCASE');

interface NocaseComparison { left: [number, number]; op: number; right: [number, number]; end: number }

/**
 * `a = b COLLATE NOCASE` (or the collation on the left, or on both) starting at
 * token `k`, when it is a condition on its own: two values and one comparison,
 * with nothing around them that binds tighter. Anything else is left for
 * Postgres to refuse, which names the field.
 */
function nocaseComparison(tokens: Token[], k: number, lo: number, hi: number): NocaseComparison | null {
    if (k > lo && !startsCondition(tokens[k - 1])) return null;
    const leftEnd = valueEnd(tokens, k, hi);
    if (leftEnd < 0) return null;
    const op = isNocase(tokens, leftEnd, hi) ? leftEnd + 2 : leftEnd;
    if (op >= hi || tokens[op].kind !== 'op' || !COMPARISONS.has(tokens[op].text)) return null;
    const rightEnd = valueEnd(tokens, op + 1, hi);
    if (rightEnd < 0) return null;
    const end = isNocase(tokens, rightEnd, hi) ? rightEnd + 2 : rightEnd;
    const isFolded = op !== leftEnd || end !== rightEnd;
    if (!isFolded || (end < hi && !endsCondition(tokens[end]))) return null;
    return { left: [k, leftEnd], op, right: [op + 1, rightEnd], end };
}

/** Tokens `k` up to `next` replaced by `text`. */
interface Rewrite { text: string; next: number }
type Render = (lo: number, hi: number) => string;

/** The keyword rewrites that replace one or two tokens: LIKE, CAST(… AS REAL), COLLATE BINARY. */
function keywordRewrite(tokens: Token[], k: number, hi: number): Rewrite | null {
    const t = tokens[k];
    if (isWord(t, 'LIKE')) return { text: 'ILIKE', next: k + 1 };
    // SQLite's REAL is a double; Postgres's is a float4, and round(x, n) takes a NUMERIC.
    if (isWord(t, 'REAL') && isWord(tokens[k - 1], 'AS') && isOp(tokens[k + 1], ')')) return { text: 'NUMERIC', next: k + 1 };
    // Byte order: what Postgres calls the "C" collation.
    if (isWord(t, 'COLLATE') && k + 1 < hi && isWord(tokens[k + 1], 'BINARY')) return { text: 'COLLATE "C"', next: k + 2 };
    return null;
}

/** A call with a rule (ifnull, iif, instr, min, max), its arguments rewritten first. */
function callRewrite(tokens: Token[], k: number, hi: number, render: Render): Rewrite | null {
    const t = tokens[k];
    const rule = t.kind === 'word' && isOp(tokens[k + 1], '(') ? RULES[t.text.toLowerCase()] : undefined;
    const close = rule ? closingParen(tokens, k + 1, hi) : -1;
    if (!rule || close < 0) return null;
    const text = rule(argRanges(tokens, k + 1, close).map(([a, b]) => render(a, b)));
    return text === null ? null : { text, next: close + 1 };
}

function rewriteAt(tokens: Token[], k: number, lo: number, hi: number, render: Render): Rewrite | null {
    const folded = nocaseComparison(tokens, k, lo, hi);
    if (folded) {
        const side = ([a, b]: [number, number]): string => `lower(${render(a, b)})`;
        return { text: `${side(folded.left)} ${tokens[folded.op].text} ${side(folded.right)}`, next: folded.end };
    }
    return keywordRewrite(tokens, k, hi) || callRewrite(tokens, k, hi, render);
}

/** The expression with the SQLite calls and keywords rewritten for Postgres; unchanged when it is not an expression. */
export function rewriteSqliteCalls(expr: string): string {
    if (typeof expr !== 'string' || !expr) return expr;
    const lexed = tokenize(expr);
    if ('error' in lexed || !lexed.tokens.length) return expr;
    const tokens = lexed.tokens;

    const render: Render = (lo, hi) => {
        if (lo >= hi) return '';
        let out = '';
        let cursor = tokens[lo].at;
        let k = lo;
        while (k < hi) {
            const rewrite = rewriteAt(tokens, k, lo, hi, render);
            if (!rewrite) { k += 1; continue; }
            out += expr.slice(cursor, tokens[k].at) + rewrite.text;
            cursor = tokens[rewrite.next - 1].end;
            k = rewrite.next;
        }
        return out + expr.slice(cursor, tokens[hi - 1].end);
    };

    return expr.slice(0, tokens[0].at) + render(0, tokens.length) + expr.slice(tokens[tokens.length - 1].end);
}

/** The SQLite-only functions an expression calls that Postgres has no form for (lower case, each once). */
export function sqliteOnlyFunctions(expr: unknown): string[] {
    if (typeof expr !== 'string' || !expr) return [];
    const lexed = tokenize(expr);
    if ('error' in lexed) return [];
    const out: string[] = [];
    lexed.tokens.forEach((t, k) => {
        const name = t.text.toLowerCase();
        if (t.kind === 'word' && isOp(lexed.tokens[k + 1], '(') && SQLITE_ONLY.has(name) && !out.includes(name)) out.push(name);
    });
    return out;
}
