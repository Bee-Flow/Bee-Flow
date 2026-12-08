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

/** The expression with the SQLite calls and LIKE rewritten for Postgres; unchanged when it is not an expression. */
export function rewriteSqliteCalls(expr: string): string {
    if (typeof expr !== 'string' || !expr) return expr;
    const lexed = tokenize(expr);
    if ('error' in lexed || !lexed.tokens.length) return expr;
    const tokens = lexed.tokens;

    const render = (lo: number, hi: number): string => {
        if (lo >= hi) return '';
        let out = '';
        let cursor = tokens[lo].at;
        let k = lo;
        while (k < hi) {
            const t = tokens[k];
            if (t.kind === 'word' && t.text.toUpperCase() === 'LIKE') {
                out += `${expr.slice(cursor, t.at)}ILIKE`;
                cursor = t.end;
                k += 1;
                continue;
            }
            const rule = t.kind === 'word' && isOp(tokens[k + 1], '(') ? RULES[t.text.toLowerCase()] : undefined;
            const close = rule ? closingParen(tokens, k + 1, hi) : -1;
            const replacement = rule && close > 0
                ? rule(argRanges(tokens, k + 1, close).map(([a, b]) => render(a, b)))
                : null;
            if (replacement === null) { k += 1; continue; }
            out += expr.slice(cursor, t.at) + replacement;
            cursor = tokens[close].end;
            k = close + 1;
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
