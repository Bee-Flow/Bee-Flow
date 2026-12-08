/**
 * Full-text search on an App Studio field: the names and the SQL shapes that the
 * migration planner (which builds the index) and the query compiler (which reads
 * through it) must agree on. Both sides import them from here, so the index the
 * planner makes is the one a `search` filter can use.
 *
 * A field opts in with `fulltext: true` (text and richtext fields with a column).
 *
 *   Postgres  a GIN expression index on to_tsvector('simple', coalesce(col, '')),
 *             named ixs_<hash of table id and field id>. A query only uses it when
 *             it repeats exactly the same expression, so both sides take it from
 *             ftsDocumentSql().
 *   SQLite    an FTS5 table _fts_<hash> (id UNINDEXED, body) kept in step by three
 *             triggers, each FTS row under the rowid of its app row so a trigger
 *             finds it by rowid. Named off the stable ids, like a junction table, so a table
 *             or field rename never moves it. It starts with an underscore, which no
 *             table key can, so it never meets an app table.
 *
 * The search text a person types is never handed to to_tsquery or MATCH as it is:
 * either parser refuses stray quotes, colons and operators with a syntax error. It is
 * cut into words of letters, digits and marks of any script, one character at a time
 * (no regular expression runs over request text) and every word becomes a prefix term, all of
 * them required: "TORVEL CT2" finds rows that hold a word starting with "torvel" and a
 * word starting with "ct2".
 */

import crypto from 'node:crypto';

export type Dialect = 'pg' | 'sqlite';

/** At most this many words of one search value take part; the rest are ignored. */
export const MAX_SEARCH_TERMS = 12;
/** A word longer than this is cut, so one pasted blob cannot make a huge query. */
export const MAX_TERM_LENGTH = 64;

function shortHash(text: string): string {
    return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function quoteIdent(name: string): string {
    return '"' + String(name).replace(/"/g, '""') + '"';
}

/** The Postgres GIN index of one full-text field. */
export function fulltextIndexName(tableId: string, fieldId: string): string {
    return `ixs_${shortHash(`${tableId}:${fieldId}`)}`;
}

/** The SQLite FTS5 table of one full-text field. */
export function fulltextTableName(tableId: string, fieldId: string): string {
    return `_fts_${shortHash(`${tableId}:${fieldId}`)}`;
}

/** The SQLite triggers that keep the FTS5 table in step with the app table. */
export function fulltextTriggerNames(tableId: string, fieldId: string): { insert: string; update: string; remove: string } {
    const base = fulltextTableName(tableId, fieldId);
    return { insert: `${base}_ai`, update: `${base}_au`, remove: `${base}_ad` };
}

/**
 * The Postgres document expression. The index is built on it and a query must
 * repeat it byte for byte, or the planner cannot use the index.
 * @param column the column, already quoted
 */
export function ftsDocumentSql(column: string): string {
    return `to_tsvector('simple'::regconfig, coalesce(${column}::text, ''))`;
}

/** A letter, digit or combining mark of any script; tested on one character at a time. */
const NON_ASCII_WORD_CHAR = /^[\p{L}\p{N}\p{M}]$/u;

function isWordChar(ch: string): boolean {
    if (ch >= '0' && ch <= '9') return true;
    if (ch.charCodeAt(0) < 0x80) return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z');
    // Any script, including those without letter case (CJK, Arabic, Hebrew,
    // Thai, Devanagari): its letters, digits and marks are word characters,
    // never separators. The test sees a single character, never the text.
    return NON_ASCII_WORD_CHAR.test(ch);
}

/** The words of a text, duplicates (in any case) dropped, at most MAX_SEARCH_TERMS of at most MAX_TERM_LENGTH characters. */
function wordsOf(text: string): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    let word = '';
    const flush = () => {
        const cut = word.slice(0, MAX_TERM_LENGTH);
        const same = cut.toLowerCase();
        if (cut && !seen.has(same)) {
            seen.add(same);
            out.push(cut);
        }
        word = '';
    };
    for (const ch of text) {
        if (isWordChar(ch)) word += ch;
        else flush();
        if (out.length >= MAX_SEARCH_TERMS) break;
    }
    if (out.length < MAX_SEARCH_TERMS) flush();
    return out.slice(0, MAX_SEARCH_TERMS);
}

/**
 * The words of a search value: letters, digits and marks of any script, lower
 * case, at most MAX_SEARCH_TERMS of at most MAX_TERM_LENGTH characters,
 * duplicates dropped. Everything else (spaces, punctuation, quotes, operators)
 * separates words.
 */
export function searchTerms(value: unknown): string[] {
    if (value === null || value === undefined) return [];
    return wordsOf(String(value).toLowerCase());
}

const isAscii = (word: string): boolean => {
    for (let i = 0; i < word.length; i++) if (word.charCodeAt(i) >= 0x80) return false;
    return true;
};

/**
 * The same words for a LIKE: a word with a character outside ASCII as it was
 * typed, every other word in lower case. SQLite's LIKE folds only ASCII case,
 * so a lower-cased "école" would miss "École"; typed as it was, the word
 * finds what a contains with the same text finds. Postgres ILIKE folds every
 * case, so there it makes no difference.
 */
export function likeSearchWords(value: unknown): string[] {
    if (value === null || value === undefined) return [];
    return wordsOf(String(value)).map((w) => (isAscii(w) ? w.toLowerCase() : w));
}

/**
 * The to_tsquery text for the words: every word a prefix term, all required.
 * Words hold only letters and digits, so they need no escaping; they are quoted
 * anyway so a word such as "and" is never read as an operator. Null when there is
 * no word: an empty to_tsquery is a syntax error, so the caller compiles no filter.
 */
export function pgTsQuery(terms: readonly string[]): string | null {
    if (!terms.length) return null;
    return terms.map((t) => `'${t}':*`).join(' & ');
}

/** The FTS5 MATCH text for the words, the same meaning as pgTsQuery. Null when there is no word. */
export function sqliteMatchQuery(terms: readonly string[]): string | null {
    if (!terms.length) return null;
    return terms.map((t) => `"${t}"*`).join(' AND ');
}

/**
 * The SQL that keeps a full-text field searchable, for a table that exists.
 * CREATE … IF NOT EXISTS throughout, so a replayed plan is a no-op. On SQLite the
 * last statement fills the FTS table from the rows already there; on Postgres the
 * index build reads them itself.
 */
export function fulltextCreateDdl(p: { tableId: string; tableKey: string; fieldId: string; fieldKey: string; dialect: Dialect }): string[] {
    const table = quoteIdent(p.tableKey);
    const column = quoteIdent(p.fieldKey);
    if (p.dialect === 'pg') {
        return [`CREATE INDEX IF NOT EXISTS ${quoteIdent(fulltextIndexName(p.tableId, p.fieldId))} ON ${table} USING gin (${ftsDocumentSql(column)})`];
    }
    const fts = quoteIdent(fulltextTableName(p.tableId, p.fieldId));
    const t = fulltextTriggerNames(p.tableId, p.fieldId);
    // An FTS row carries the rowid of its app row: FTS5 looks a row up by rowid
    // (and MATCH) only, so a delete by the UNINDEXED id would read the whole FTS
    // table for every changed row. App tables are rowid tables that are never
    // copied or vacuumed, so the rowid of a row stays put; a rebuild of the
    // field drops these objects and refills them from the current rowids.
    const add = `INSERT INTO ${fts}(rowid, id, body) VALUES (new.rowid, new."id", new.${column})`;
    const remove = `DELETE FROM ${fts} WHERE rowid = old.rowid`;
    return [
        `CREATE VIRTUAL TABLE IF NOT EXISTS ${fts} USING fts5(id UNINDEXED, body, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')`,
        `CREATE TRIGGER IF NOT EXISTS ${quoteIdent(t.insert)} AFTER INSERT ON ${table} BEGIN ${add}; END`,
        `CREATE TRIGGER IF NOT EXISTS ${quoteIdent(t.update)} AFTER UPDATE OF ${column} ON ${table} BEGIN ${remove}; ${add}; END`,
        `CREATE TRIGGER IF NOT EXISTS ${quoteIdent(t.remove)} AFTER DELETE ON ${table} BEGIN ${remove}; END`,
        `DELETE FROM ${fts}`,
        `INSERT INTO ${fts}(rowid, id, body) SELECT rowid, "id", ${column} FROM ${table} WHERE ${column} IS NOT NULL`,
    ];
}

/** The SQL that removes a field's full-text objects. IF EXISTS throughout. */
export function fulltextDropDdl(p: { tableId: string; fieldId: string; dialect: Dialect }): string[] {
    if (p.dialect === 'pg') return [`DROP INDEX IF EXISTS ${quoteIdent(fulltextIndexName(p.tableId, p.fieldId))}`];
    const t = fulltextTriggerNames(p.tableId, p.fieldId);
    return [
        `DROP TRIGGER IF EXISTS ${quoteIdent(t.insert)}`,
        `DROP TRIGGER IF EXISTS ${quoteIdent(t.update)}`,
        `DROP TRIGGER IF EXISTS ${quoteIdent(t.remove)}`,
        `DROP TABLE IF EXISTS ${quoteIdent(fulltextTableName(p.tableId, p.fieldId))}`,
    ];
}

/**
 * The WHERE fragment that keeps the rows whose field holds every word, through the
 * index. `column` is the quoted column (Postgres reads it inside the document
 * expression, SQLite through the FTS table). Null when the value has no word: the
 * caller then compiles no filter at all.
 */
export function fulltextWhere(p: { tableId: string; fieldId: string; column: string; value: unknown; dialect: Dialect }): { sql: string; params: string[] } | null {
    const terms = searchTerms(p.value);
    if (p.dialect === 'pg') {
        const q = pgTsQuery(terms);
        return q ? { sql: `${ftsDocumentSql(p.column)} @@ to_tsquery('simple'::regconfig, ?)`, params: [q] } : null;
    }
    const q = sqliteMatchQuery(terms);
    if (!q) return null;
    const fts = quoteIdent(fulltextTableName(p.tableId, p.fieldId));
    return { sql: `"id" IN (SELECT "id" FROM ${fts} WHERE ${fts} MATCH ?)`, params: [q] };
}
