/**
 * A mailbox file import, FROM A FILE ROW TO A TABLE ROW: the cells of a batch mapped to the
 * table's fields (mailboxFileImport.mts mapRows), then the table's derive rules (derive/). The
 * write, its dry run (mailboxFileImportWrite.mts) and the preview (mailboxFileImportPreview.mts)
 * all read a file's rows through `tableRows`, so a row never looks different in one of them.
 *
 * The row filter (mailboxFileImportFilter.mts) comes first: a row it leaves out is not mapped for
 * the table and never reaches the rules.
 *
 * The rules are opened once per read of a file, by its first batch: the column plan of the file
 * says which fields it supplies, and a rule that reads a stored field the file has no column for
 * is skipped for that file (derive/deriveCompile.mts `available`).
 */

import { createRequire } from 'node:module';
import type { ColumnPlan, ImportTable } from './mailboxFileImport.mts';
import type { DeriveSession } from './derive/deriveSession.mts';
import type { DeriveFailure } from './derive/deriveCompile.mts';
import type { FileTarget, WriteDeps } from './mailboxFileImportWrite.mts';
import type { RowFilter } from './mailboxFileImportFilter.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Cell = string | number | boolean | Date | null;
/** What the rules need of the write's seams: the row writer and lookup of a link rule, the sandbox of a code rule. */
export type DeriveRowDeps = Pick<WriteDeps, 'writeRecordBatch' | 'compileKeyIndex' | 'query' | 'openDeriveCode'>;

/** The table's derive rules for one read of a file. */
export type RowDeriver = {
    /** Rule failures so far, one per row and rule. */
    errors: () => number;
    /** The first failures of the read (derive/deriveSession.mts): row of the file (from 1), rule, field, reason. */
    failures: () => DeriveFailure[];
    close: () => void;
    /** The rules of the run, opened by the first batch (its plan says which fields the file supplies). */
    session: (plan: ColumnPlan, extra: Obj) => DeriveSession | null;
    /** A linked row that does not exist yet shows as empty (the preview) instead of as PENDING_LINK. */
    show: boolean;
};

/**
 * The derive rules of the target's table for one read of a file. `dryRun`: nothing is written, so
 * a linked row that would be created is not. `added`: gets the rows the link rules add.
 */
export function rowDeriver(target: Pick<FileTarget, 'app' | 'model' | 'table'>, deps: DeriveRowDeps, opts: { dryRun?: boolean; show?: boolean; added?: Map<string, string[]> } = {}): RowDeriver {
    const rules = (target.table as { derive?: unknown }).derive;
    let session: DeriveSession | null = null;
    return {
        show: opts.show === true,
        errors: () => (session ? session.errors() : 0),
        failures: () => (session ? session.failures() : []),
        close: () => { if (session) session.close(); },
        session: (plan, extra) => {
            if (!Array.isArray(rules) || !rules.length) return null;
            const { openDerive } = nodeRequire('./derive/deriveSession.mts') as typeof import('./derive/deriveSession.mts');
            session ??= openDerive({ app: target.app, model: target.model, table: target.table as never }, {
                available: [...plan.byField.keys(), ...Object.keys(extra)], dryRun: opts.dryRun, added: opts.added,
                deps: {
                    writeRecordBatch: deps.writeRecordBatch as never, openCode: deps.openDeriveCode,
                    ...(deps.compileKeyIndex ? { compileKeyIndex: deps.compileKeyIndex as never } : {}),
                    ...(deps.query ? { query: deps.query } : {}),
                },
            });
            return session;
        },
    };
}

/** How one read of a file shapes its rows: the column plan, the fixed values, and the row filter with the file's header. */
export type RowShape = {
    plan: ColumnPlan;
    extra?: Obj;
    /** The import's row filter for this read (mailboxFileImportFilter.mts); null or absent: every row. */
    filter?: RowFilter | null;
    /** The header row of the file: the names the filter reads the cells by. */
    header?: readonly Cell[];
    /** The preview: rows the filter leaves out are handed back too (mapped, without the rules) and named in `leftOut`. */
    showLeftOut?: boolean;
};

export type TableRowsOut = { values: Obj[]; unreadableCells: number; leftOut?: number[] };

/** The table's derive rules over mapped rows; `positions` is each row's row of the file when the filter left rows out. */
async function derived(mapped: { values: Obj[]; unreadableCells: number }, shape: RowShape, derive: RowDeriver, positions?: number[]): Promise<TableRowsOut> {
    const extra = shape.extra || {};
    const session = derive.session(shape.plan, extra);
    if (!session || !session.active) return mapped;
    const values = (await session.apply(mapped.values, positions ? { positions } : {})).rows;
    if (derive.show) {
        const { PENDING_LINK } = nodeRequire('./derive/deriveLinks.mts') as typeof import('./derive/deriveLinks.mts');
        for (const row of values) for (const t of session.targets) if (row[t] === PENDING_LINK) row[t] = null;
    }
    return { values, unreadableCells: mapped.unreadableCells };
}

/** The preview's rows: the kept ones as they land, the left-out ones mapped only, in the file's order. */
function withLeftOut(cells: Cell[][], table: ImportTable, shape: RowShape, kept: number[], out: TableRowsOut): TableRowsOut {
    const { mapRows } = nodeRequire('./mailboxFileImport.mts') as typeof import('./mailboxFileImport.mts');
    const keptAt = new Map(kept.map((index, i) => [index, i]));
    const others = cells.map((_, i) => i).filter((i) => !keptAt.has(i));
    const dropped = mapRows(others.map((i) => cells[i]), table, shape.plan, shape.extra || {}).values;
    const droppedAt = new Map(others.map((index, i) => [index, i]));
    const values = cells.map((_, i) => (keptAt.has(i) ? out.values[keptAt.get(i) as number] : dropped[droppedAt.get(i) as number]));
    return { values, unreadableCells: out.unreadableCells, leftOut: others };
}

/**
 * One batch of a file as rows of the table: the row filter first (a row it leaves out goes no
 * further), its cells mapped to fields (mailboxFileImport.mts mapRows), then the table's derive
 * rules. Every reader of a file's rows goes through here.
 */
export async function tableRows(cells: Cell[][], table: ImportTable, shape: RowShape, derive: RowDeriver): Promise<TableRowsOut> {
    const { mapRows } = nodeRequire('./mailboxFileImport.mts') as typeof import('./mailboxFileImport.mts');
    const extra = shape.extra || {};
    const filter = shape.filter || null;
    if (!filter) return derived(mapRows(cells, table, shape.plan, extra), shape, derive);
    const verdict = filter.judge(cells, shape.header || [], () => mapRows(cells, table, shape.plan, extra).values);
    const out = await derived(mapRows(verdict.kept.map((i) => cells[i]), table, shape.plan, extra), shape, derive, verdict.positions);
    return shape.showLeftOut ? withLeftOut(cells, table, shape, verdict.kept, out) : out;
}
