/**
 * A mailbox connector's file import, the DRY RUN: what the next sync would import, without
 * writing anything (mailboxFileImportRun.mts runs the import itself). It reads the mail in the
 * connector's look-back window, picks the files that match, and shows the first rows of the
 * first files as they would land in the table; with a key or "the file is the whole list" it also
 * counts what the import would do. The connector may be one that is not saved yet. With a row filter
 * the rows shown are still the first rows of the file: the ones it leaves out are named in `leftOut`.
 */

import { createRequire } from 'node:module';
import {
    attachmentGrainOf, importCandidates, planColumns,
    type Candidate, type FileImportConfig, type ImportTable,
} from './mailboxFileImport.mts';
import { dryRunCounts, tooManyRows, type FileTarget } from './mailboxFileImportWrite.mts';
import { rowDeriver, tableRows, type TableRowsOut } from './mailboxFileImportRows.mts';
import { openRowFilter } from './mailboxFileImportFilter.mts';
import { fetchChecked, importCaps, refOf, resolveIdentity, unseen, type ImportDeps } from './mailboxFileImportRun.mts';
import { problemError, readerFor } from './mailboxFileImportRead.mts';
import type { ImportCounts } from '../stores/studioAppData/mailFileImports.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: ImportTable[]; connectors?: Obj[] };
type Identity = Awaited<ReturnType<typeof resolveIdentity>>;
type ImportError = Error & { status?: number; code?: string };

/** Files the preview reads, so a dry run stays a quick look. */
export const PREVIEW_FILES = 3;
/** Rows of each file the preview shows. */
export const PREVIEW_ROWS = 10;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export type PreviewFile = {
    file: string;
    sheet?: string | null;
    totalRows?: number;
    rows?: Obj[];
    mapping?: Array<{ field: string; column: string }>;
    ignoredColumns?: string[];
    missingColumns?: string[];
    unreadableCells?: number;
    /** Failures of the table's derive rules in the rows shown, one per row and rule. */
    deriveErrors?: number;
    /** With a row filter: the rows shown that it leaves out (indexes in `rows`), and those it failed on. */
    leftOut?: number[];
    filterErrors?: number;
    /** With a key or removal set: what the import would do, row by row counted. */
    counts?: ImportCounts;
    problem?: { code: string; message: string };
};

/** Read one file for the preview: nothing is written, and every failure is just shown. */
async function previewOne(ctx: { app: App; model: Model; connector: Obj; table: ImportTable; deps: ImportDeps }, candidate: Candidate, identity: Identity): Promise<PreviewFile> {
    const { app, model, connector, table, deps } = ctx;
    const fi = connector.fileImport as FileImportConfig;
    const caps = importCaps(deps.env);
    try {
        const buffer = await fetchChecked(candidate, identity, caps.maxBytes, deps);
        const total = await readerFor(buffer, candidate.format, fi, caps)(null);
        if (caps.maxRows > 0 && total.rows > caps.maxRows) {
            throw tooManyRows(total.rows, caps.maxRows);
        }
        const plan = planColumns(total.header, table, fi.columns);
        const extra = fi.fileNameField ? { [fi.fileNameField]: candidate.name } : {};
        const target: FileTarget = { app, model, connectorId: String(connector.id), table, fi, file: candidate.name, ref: refOf(candidate) };
        let first: TableRowsOut = { values: [], unreadableCells: 0 };
        // The rows as they would land: filtered, mapped, then the table's derive rules (nothing is written or made).
        const derive = rowDeriver(target, deps, { dryRun: true, show: true });
        const filter = openRowFilter(fi);
        try {
            await readerFor(buffer, candidate.format, fi, caps, PREVIEW_ROWS)(async (rows, header) => {
                first = await tableRows(rows, table, { plan, extra, filter, header, showLeftOut: true }, derive);
            });
        } finally {
            derive.close();
        }
        const counted = (Array.isArray(fi.matchOn) && fi.matchOn.length) || fi.removeMissing
            ? { counts: await dryRunCounts(readerFor(buffer, candidate.format, fi, caps), target, deps) } : {};
        return {
            file: candidate.name, sheet: total.sheet, totalRows: total.rows, rows: first.values,
            mapping: plan.mapping, ignoredColumns: plan.ignoredColumns, missingColumns: plan.missingColumns, unreadableCells: first.unreadableCells,
            ...(derive.errors() ? { deriveErrors: derive.errors() } : {}),
            ...(filter ? { leftOut: first.leftOut || [], filterErrors: filter.errors() } : {}),
            ...counted,
        };
    } catch (e) {
        const err = e as ImportError;
        const known = err.status === 422 && typeof err.code === 'string';
        return { file: candidate.name, problem: { code: known ? String(err.code) : 'provider_failed', message: String(err.message || err).slice(0, 300) } };
    }
}

/**
 * What the next sync would import, without writing anything: the mail in the connector's
 * look-back window, the files that match, and the first rows of the first files as they
 * would land in the table. The connector may be one that is not saved yet. `handled` names
 * the newest matching file that an earlier sync already handled, so an empty preview can say
 * why it is empty (and the log entry it can be imported again from).
 */
export async function previewFileImport(app: App, model: Model, connector: Obj, deps: ImportDeps) {
    const fi = connector.fileImport;
    if (!isObject(fi)) throw problemError('no_file_import', 'This connector does not import files.');
    const table = (model.tables || []).find((t) => t && t.id === fi.tableId) || null;
    if (!table) throw problemError('table_missing', 'The table the rows go into does not exist.');
    const run = deps.runConnector || nodeRequire('./connectors').runConnector;
    const result = await run(connector, { app, viewerId: app.userId, params: {}, systemArgs: {}, trace: true });
    const candidates = importCandidates(attachmentGrainOf(result?.grains, connector), fi as FileImportConfig);
    const { fresh, known } = await unseen(app, model, connector, candidates, deps);
    const identity = fresh.length ? await resolveIdentity(connector, app, deps) : null;
    const files: PreviewFile[] = [];
    for (const c of fresh.slice(0, PREVIEW_FILES)) files.push(await previewOne({ app, model, connector, table, deps }, c, identity as Identity));
    return {
        mailbox: typeof result?.meta?.mailbox === 'string' ? result.meta.mailbox : null,
        table: table.id,
        filesFound: candidates.length,
        alreadyImported: known.length,
        wouldImport: fresh.length,
        files,
        notShown: Math.max(0, fresh.length - files.length),
        ...(known.length ? { handled: { file: known[0].name } } : {}),
    };
}
