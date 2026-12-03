/**
 * Many single-row INSERTs of one table as a few multi-row INSERTs, for the bulk writers
 * (records.js writeRecordBatch with `multiRow`, used by upsertByKey.mts and the mailbox file
 * import). The rows stay exactly the rows compileInsert compiled, ids and stamps included; only
 * the round trips change: a statement of 1,000 rows instead of 1,000 statements.
 *
 * Only statements with the same column list are joined, in order, and a joined statement keeps
 * under MAX_PARAMS bound values (SQLite's default variable limit is 32,766, Postgres's 65,535).
 * A statement that is not a plain `INSERT INTO … (…) VALUES (…)` (an autonumber's sub-select,
 * a link row) is passed through as it was.
 */

type Statement = { sql: string; params: unknown[] };

export const MAX_PARAMS = 30_000;

const VALUES = ') VALUES (';

/** The column part and the value tuple of a plain single-row INSERT, or null. */
function split(sql: string): { head: string; tuple: string } | null {
    if (!sql.startsWith('INSERT INTO ')) return null;
    const at = sql.indexOf(VALUES);
    if (at < 0 || sql.indexOf(VALUES, at + 1) >= 0) return null;
    const tuple = sql.slice(at + VALUES.length - 1);
    // Placeholders only: anything else (a sub-select) keeps its own statement.
    for (const ch of tuple) if (!(ch === '?' || ch === ',' || ch === ' ' || ch === '(' || ch === ')')) return null;
    return { head: sql.slice(0, at + 1), tuple };
}

export function mergeInserts(statements: Statement[], maxParams = MAX_PARAMS): Statement[] {
    const out: Statement[] = [];
    let open: { head: string; tuples: string[]; params: unknown[] } | null = null;
    const close = () => {
        if (open) out.push({ sql: `${open.head} VALUES ${open.tuples.join(', ')}`, params: open.params });
        open = null;
    };
    for (const s of statements) {
        const parts = split(s.sql);
        if (!parts) { close(); out.push(s); continue; }
        if (open && (open.head !== parts.head || open.params.length + s.params.length > maxParams)) close();
        if (!open) open = { head: parts.head, tuples: [], params: [] };
        open.tuples.push(parts.tuple);
        for (const p of s.params) open.params.push(p);
    }
    close();
    return out;
}
