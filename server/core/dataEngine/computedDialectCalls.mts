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
 *   CAST(x AS INTEGER | REAL | NUMERIC …)                   the leading number of x as text, 0 when there
 *                    is none, NULL for NULL (SQLite's CAST); Postgres's own CAST refuses '12 kg' (22P02)
 *   a IS b, a IS NOT b   a IS [NOT] DISTINCT FROM b         SQLite's null-safe comparison (b not NULL/TRUE/FALSE)
 *   x COLLATE BINARY x COLLATE "C"                          byte order
 *   a = b COLLATE NOCASE   lower(a) = lower(b)              any comparison that is a condition on its
 *                                                           own; the collation may stand on any value
 *                                                           of either operand (a || b = c COLLATE NOCASE)
 *   a COLLATE NOCASE IN (x, y)   lower(a) IN (lower(x), lower(y))
 *   a IN (x, y) COLLATE NOCASE   a IN (x, y)                the collation of the outcome: SQLite
 *                                                           compares the list as if it were not there
 *   a LIKE b COLLATE NOCASE      a ILIKE b                  SQLite's LIKE does not look at a collation
 *
 * COLLATE NOCASE anywhere else (a value on its own, BETWEEN, a list item, next
 * to another collation, inside a call) stays in the text and Postgres refuses
 * it, by the field's name: there is no form that is sure to mean the same.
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

/** Tokens `k` up to `next` replaced by `text`. */
interface Rewrite { text: string; next: number }
type Render = (lo: number, hi: number) => string;
/** What a rewrite works with: the renderer of a token range, and the COLLATE NOCASE tokens it leaves out. */
interface Context { render: Render; dropped: Set<number> }

/** What joins the values of one operand: everything that binds tighter than a comparison. */
const OPERAND_OPS = new Set(['||', '+', '-', '*', '/', '%']);

interface Operand { end: number; nocase: number[] }

/**
 * The operand that starts at token `k`: values joined by arithmetic or `||`,
 * each of which may carry COLLATE NOCASE (in SQLite the collation of any value
 * of an operand decides the comparison the operand stands in). Null when it is
 * not that, or when it names another collation: in SQLite the leftmost one
 * wins, and that is left for Postgres to refuse.
 */
function operandAt(tokens: Token[], k: number, hi: number): Operand | null {
    const nocase: number[] = [];
    let at = k;
    for (;;) {
        at = valueEnd(tokens, at, hi);
        if (at < 0) return null;
        while (isNocase(tokens, at, hi)) {
            nocase.push(at);
            at += 2;
        }
        if (at < hi && isWord(tokens[at], 'COLLATE')) return null;
        if (at >= hi || tokens[at].kind !== 'op' || !OPERAND_OPS.has(tokens[at].text)) return { end: at, nocase };
        at += 1;
    }
}

const isConditionEnd = (tokens: Token[], end: number, hi: number): boolean => end >= hi || endsCondition(tokens[end]);
const drop = (cx: Context, ...operands: Operand[]): void => operands.forEach((o) => o.nocase.forEach((n) => cx.dropped.add(n)));

/** `left <op> right` with COLLATE NOCASE on a value of either side: lower() around both sides. */
function foldComparison(tokens: Token[], k: number, left: Operand, hi: number, cx: Context): Rewrite | null {
    const op = left.end;
    const right = operandAt(tokens, op + 1, hi);
    if (!right || !isConditionEnd(tokens, right.end, hi) || left.nocase.length + right.nocase.length === 0) return null;
    drop(cx, left, right);
    return { text: `lower(${cx.render(k, op)}) ${tokens[op].text} lower(${cx.render(op + 1, right.end)})`, next: right.end };
}

/**
 * `left [NOT] LIKE right`: SQLite's LIKE does not look at a collation, so
 * COLLATE NOCASE on an operand goes. Nothing is replaced here (LIKE itself is a
 * keyword rewrite); the tokens are left out where they stand.
 */
function dropAroundLike(tokens: Token[], like: number, left: Operand, hi: number, cx: Context): null {
    const right = operandAt(tokens, like + 1, hi);
    if (!right) return null;
    const escaped = right.end < hi && isWord(tokens[right.end], 'ESCAPE') ? valueEnd(tokens, right.end + 1, hi) : right.end;
    if (escaped >= 0 && isConditionEnd(tokens, escaped, hi)) drop(cx, left, right);
    return null;
}

/**
 * `left [NOT] IN (…)`. COLLATE NOCASE on a value of the left operand decides how
 * the list is compared: lower() around the operand and every item. After the
 * list it is the collation of the outcome, which is compared with nothing: it
 * goes.
 */
function foldIn(tokens: Token[], at: { k: number; open: number; negated: boolean }, left: Operand, hi: number, cx: Context): Rewrite | null {
    const close = closingParen(tokens, at.open, hi);
    if (close < 0) return null;
    const trailing = isNocase(tokens, close + 1, hi);
    const end = trailing ? close + 3 : close + 1;
    if (!isConditionEnd(tokens, end, hi)) return null;
    if (trailing) cx.dropped.add(close + 1);
    if (!left.nocase.length) return null;
    drop(cx, left);
    const items = argRanges(tokens, at.open, close).map(([a, b]) => `lower(${cx.render(a, b)})`);
    return { text: `lower(${cx.render(at.k, left.end)}) ${at.negated ? 'NOT ' : ''}IN (${items.join(', ')})`, next: end };
}

/**
 * COLLATE NOCASE in the condition that starts at token `k`, when that is a
 * condition on its own (nothing around it that binds tighter): a comparison,
 * LIKE or IN of operands. Anything else is left for Postgres to refuse, which
 * names the field.
 */
function nocaseCondition(tokens: Token[], k: number, lo: number, hi: number, cx: Context): Rewrite | null {
    if (k > lo && !startsCondition(tokens[k - 1])) return null;
    const left = operandAt(tokens, k, hi);
    if (!left || left.end >= hi) return null;
    const negated = isWord(tokens[left.end], 'NOT');
    const at = negated ? left.end + 1 : left.end;
    if (at >= hi) return null;
    if (!negated && tokens[at].kind === 'op' && COMPARISONS.has(tokens[at].text)) return foldComparison(tokens, k, left, hi, cx);
    if (isWord(tokens[at], 'LIKE')) return dropAroundLike(tokens, at, left, hi, cx);
    if (isWord(tokens[at], 'IN') && isOp(tokens[at + 1], '(')) return foldIn(tokens, { k, open: at + 1, negated }, left, hi, cx);
    return null;
}

/** What may follow IS (or IS NOT) in Postgres; anything else is SQLite's null-safe comparison. */
const IS_OPERANDS = new Set(['NULL', 'TRUE', 'FALSE', 'UNKNOWN', 'DISTINCT']);

/** `a IS b` → `a IS NOT DISTINCT FROM b`, `a IS NOT b` → `a IS DISTINCT FROM b` (b not NULL, TRUE or FALSE). */
function isRewrite(tokens: Token[], k: number, hi: number): Rewrite | null {
    if (!isWord(tokens[k], 'IS')) return null;
    const negated = isWord(tokens[k + 1], 'NOT');
    const operand = tokens[negated ? k + 2 : k + 1];
    if (!operand || (negated ? k + 2 : k + 1) >= hi || isOneOf(operand, IS_OPERANDS)) return null;
    return negated ? { text: 'IS DISTINCT FROM', next: k + 2 } : { text: 'IS NOT DISTINCT FROM', next: k + 1 };
}

/** The keyword rewrites that replace one or two tokens: LIKE, IS [NOT] <value>, CAST(… AS REAL), COLLATE BINARY. */
function keywordRewrite(tokens: Token[], k: number, hi: number): Rewrite | null {
    const t = tokens[k];
    if (isWord(t, 'LIKE')) return { text: 'ILIKE', next: k + 1 };
    const is = isRewrite(tokens, k, hi);
    if (is) return is;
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

/**
 * The leading number of a text, as SQLite's CAST reads it: leading white space
 * skipped, an optional sign, the digits (for a real also a fraction and an
 * exponent), nothing after them read. No number at all is 0, NULL stays NULL.
 * Postgres's own CAST refuses the whole text instead (SQLSTATE 22P02), and
 * rounds 2.5 to 3 where SQLite truncates to 2.
 */
const LEADING_INTEGER = String.raw`'^\s*((?:[+-]?[0-9]+)?)'`;
const LEADING_REAL = String.raw`'^\s*((?:[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?)?)'`;
const lenientCast = (value: string, pattern: string, type: string): string =>
    `CAST(regexp_replace(substring((${value})::text from ${pattern}), '^$', '0') AS ${type})`;

/** SQLite's type affinity of a CAST target: what it reads a number with, or null for a type that is not a number. */
function castAffinity(typeName: string): 'integer' | 'real' | null {
    if (typeName.includes('INT')) return 'integer';
    if (/REAL|FLOA|DOUB|NUMERIC|DECIMAL/.test(typeName)) return 'real';
    return null;
}

/** CAST(x AS INTEGER | REAL | NUMERIC …) → the lenient form above, as SQLite computes it. */
function castRewrite(tokens: Token[], k: number, hi: number, render: Render): Rewrite | null {
    if (!isWord(tokens[k], 'CAST') || !isOp(tokens[k + 1], '(')) return null;
    const close = closingParen(tokens, k + 1, hi);
    if (close < 0) return null;
    let depth = 0;
    let as = -1;
    for (let j = k + 2; j < close && as < 0; j += 1) {
        if (isOp(tokens[j], '(')) depth += 1;
        else if (isOp(tokens[j], ')')) depth -= 1;
        else if (depth === 0 && isWord(tokens[j], 'AS')) as = j;
    }
    if (as < 0 || as === k + 2) return null;
    const typeName = tokens.slice(as + 1, close).map((t) => t.text.toUpperCase()).join(' ');
    const affinity = castAffinity(typeName);
    if (!affinity) return null;
    const value = render(k + 2, as);
    const text = affinity === 'integer' ? lenientCast(value, LEADING_INTEGER, 'BIGINT') : lenientCast(value, LEADING_REAL, 'NUMERIC');
    return { text, next: close + 1 };
}

function rewriteAt(tokens: Token[], k: number, lo: number, hi: number, cx: Context): Rewrite | null {
    // A COLLATE NOCASE that a condition before it gave up: nothing in its place.
    if (cx.dropped.has(k)) return { text: '', next: k + 2 };
    return nocaseCondition(tokens, k, lo, hi, cx) || keywordRewrite(tokens, k, hi)
        || castRewrite(tokens, k, hi, cx.render) || callRewrite(tokens, k, hi, cx.render);
}

/** The expression with the SQLite calls and keywords rewritten for Postgres; unchanged when it is not an expression. */
export function rewriteSqliteCalls(expr: string): string {
    if (typeof expr !== 'string' || !expr) return expr;
    const lexed = tokenize(expr);
    if ('error' in lexed || !lexed.tokens.length) return expr;
    const tokens = lexed.tokens;

    const cx: Context = { dropped: new Set(), render: (lo, hi) => render(lo, hi) };
    const render: Render = (lo, hi) => {
        if (lo >= hi) return '';
        let out = '';
        let cursor = tokens[lo].at;
        let k = lo;
        while (k < hi) {
            const rewrite = rewriteAt(tokens, k, lo, hi, cx);
            if (!rewrite) { k += 1; continue; }
            const before = expr.slice(cursor, tokens[k].at);
            // What takes the place of nothing takes the space before it along.
            out += (rewrite.text ? before : before.trimEnd()) + rewrite.text;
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
