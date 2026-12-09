/**
 * A mailbox file import, FROM A FILE ROW TO A TABLE ROW: the cells of a batch mapped to the
 * table's fields (mailboxFileImport.mts mapRows), then the table's derive rules (derive/). The
 * write, its dry run (mailboxFileImportWrite.mts) and the preview (mailboxFileImportPreview.mts)
 * all read a file's rows through `tableRows`, so a row never looks different in one of them.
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

/**
 * One batch of a file as rows of the table: its cells mapped to fields (mailboxFileImport.mts
 * mapRows), then the table's derive rules. Every reader of a file's rows goes through here.
 */
export async function tableRows(cells: Cell[][], table: ImportTable, shape: { plan: ColumnPlan; extra?: Obj }, derive: RowDeriver): Promise<{ values: Obj[]; unreadableCells: number }> {
    const { mapRows } = nodeRequire('./mailboxFileImport.mts') as typeof import('./mailboxFileImport.mts');
    const extra = shape.extra || {};
    const mapped = mapRows(cells, table, shape.plan, extra);
    const session = derive.session(shape.plan, extra);
    if (!session || !session.active) return mapped;
    const values = (await session.apply(mapped.values)).rows;
    if (derive.show) {
        const { PENDING_LINK } = nodeRequire('./derive/deriveLinks.mts') as typeof import('./derive/deriveLinks.mts');
        for (const row of values) for (const t of session.targets) if (row[t] === PENDING_LINK) row[t] = null;
    }
    return { values, unreadableCells: mapped.unreadableCells };
}
