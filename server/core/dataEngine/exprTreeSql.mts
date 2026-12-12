/**
 * The Postgres SQL of an expression tree of exprTree.mts. A number is written as the digits the
 * tokenizer read; text is a bound parameter; a name is what the caller's resolver answers, so the
 * caller decides which names exist and what they read. Division is `a / NULLIF(b, 0)` on doubles.
 *
 * LAYER: core/, pure.
 */

import type { ExprNode } from './exprTree.mts';

/** SQL text plus the parameters it binds, in the order of their `?`. */
export interface SqlPart { sql: string; params: unknown[] }

/** What a name compiles to: the caller's SQL for it, or null for a name that does not exist here. */
export type NameResolver = (path: string[]) => SqlPart | null;

export class ExprSqlError extends Error {}

const SQL_FUNCTIONS: Readonly<Record<string, (args: string[]) => string>> = Object.freeze({
    coalesce: (a) => `COALESCE(${a.join(', ')})`,
    abs: (a) => `ABS(${a[0]})`,
    // Postgres rounds to places only on numeric; the result goes back to a double.
    round: (a) => (a.length > 1 ? `CAST(ROUND(CAST(${a[0]} AS numeric), CAST(${a[1]} AS integer)) AS double precision)` : `ROUND(${a[0]})`),
    greatest: (a) => `GREATEST(${a.join(', ')})`,
    least: (a) => `LEAST(${a.join(', ')})`,
});

/** The SQL of a leaf (a literal or a name), or null when `n` is no leaf. */
function leafSql(n: ExprNode, params: unknown[], resolve: NameResolver): string | null {
    switch (n.k) {
        case 'num': return n.v;
        case 'str': params.push(n.v); return 'CAST(? AS text)';
        case 'bool': return n.v ? 'TRUE' : 'FALSE';
        case 'null': return 'NULL';
        case 'ref': {
            const part = resolve(n.path);
            if (!part) throw new ExprSqlError(`unknown name: ${n.path.join('.')}`);
            params.push(...part.params);
            return part.sql;
        }
        default: return null;
    }
}

/**
 * The Postgres SQL of a tree. `resolve` answers every name; a function the SQL map does not hold
 * (a caller's own) goes through `callSql`. Throws ExprSqlError for a name that does not resolve.
 */
export function exprToSql(node: ExprNode, resolve: NameResolver, callSql: Readonly<Record<string, (args: string[]) => string>> = SQL_FUNCTIONS): SqlPart {
    const params: unknown[] = [];
    const go = (n: ExprNode): string => {
        const leaf = leafSql(n, params, resolve);
        if (leaf !== null) return leaf;
        switch (n.k) {
            case 'neg': return `(-${go(n.a)})`;
            case 'not': return `(NOT ${go(n.a)})`;
            case 'bin': {
                const a = go(n.a);
                const b = go(n.b);
                if (n.op === '/') return `(CAST(${a} AS double precision) / NULLIF(CAST(${b} AS double precision), 0))`;
                return `(${a} ${n.op} ${b})`;
            }
            case 'cmp': { const a = go(n.a); return `(${a} ${n.op} ${go(n.b)})`; }
            case 'logic': { const a = go(n.a); return `(${a} ${n.op.toUpperCase()} ${go(n.b)})`; }
            case 'case': {
                const parts = n.whens.map((w) => { const when = go(w.when); return `WHEN ${when} THEN ${go(w.then)}`; });
                return `(CASE ${parts.join(' ')}${n.else ? ` ELSE ${go(n.else)}` : ''} END)`;
            }
            case 'call': {
                const fn = Object.hasOwn(callSql, n.fn) ? callSql[n.fn] : null;
                if (!fn) throw new ExprSqlError(`${n.fn}() has no SQL here`);
                return fn(n.args.map(go));
            }
            default: throw new ExprSqlError('unknown expression part');
        }
    };
    const sql = go(node);
    return { sql, params };
}
