/**
 * Every row of a record list, page by page, in the list's own order: the keyset pages of
 * queryCompiler.compileRecordList, each next cursor minted by its nextCursor. A caller that walks
 * a whole table (an export, a copy) reads it through here, so it never mints a cursor of the wrong
 * kind: a raw table without a sort reads in load order (queryCompilerOrder.mts loadOrder), whose
 * cursor carries every sort value, not the (value, id) pair of a `sort` read.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type Compiled = { sql: string; params: unknown[]; primaryField: string; limit: number; orderFields?: string[] };
type Compiler = {
    compileRecordList: (table: unknown, opts: Record<string, unknown>, accessFilter: unknown) => Compiled;
    nextCursor: (compiled: Compiled, lastRow: Row) => string | null;
};

const compiler = (): Compiler => nodeRequire('./queryCompiler') as Compiler;

/**
 * The pages of a record list read with `query`, `pageRows` rows each (the last one shorter), until
 * the list ends. `opts` is the rest of the list descriptor (dialect, sort, filters).
 */
export async function* recordPages(
    tableMeta: unknown,
    opts: Record<string, unknown> & { pageRows: number },
    accessFilter: unknown,
    query: (sql: string, params: unknown[]) => Promise<{ rows: Row[] }>,
): AsyncGenerator<Row[]> {
    const qc = compiler();
    const { pageRows, ...rest } = opts;
    let cursor: string | null | undefined;
    for (;;) {
        const compiled = qc.compileRecordList(tableMeta, { ...rest, cursor, limit: pageRows }, accessFilter);
        const { rows } = await query(compiled.sql, compiled.params);
        const page = rows.length > compiled.limit ? rows.slice(0, compiled.limit) : rows;
        if (page.length) yield page;
        if (rows.length <= compiled.limit) return;
        cursor = qc.nextCursor(compiled, page[page.length - 1]);
        // A row that mints no cursor would read the first page again for ever.
        if (!cursor) throw new Error('A page of the record list ended on a row without a cursor.');
    }
}
