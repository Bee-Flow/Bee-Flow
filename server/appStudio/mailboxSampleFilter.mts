/**
 * The row filter of a mailbox file import (mailboxFileImportFilter.mts) on what is SHOWN before an
 * import: "Show the newest file" (mailboxSamples.mts) and "Preview the import"
 * (mailboxFileImportPreview.mts). Both show the rows the filter keeps, and say how many of the rows
 * read passed. A filter that keeps few rows needs more of the file read to show any, so with a
 * filter the look reads further:
 *
 *   STUDIO_MAIL_IMPORT_FILTER_SCAN   rows of a file read to find the rows a filter keeps (default 5000;
 *                                    0 means the default)
 */

import { envCap } from '../utils/envNumber.mts';
import { mapRows, planColumns, type ImportField } from './mailboxFileImport.mts';
import { openRowFilter, rowFilterProblem, type FilterFailure, type RowFilter } from './mailboxFileImportFilter.mts';

type Obj = Record<string, unknown>;
type Cells = Parameters<RowFilter['judge']>[0];
type Header = Parameters<RowFilter['judge']>[1];

/** The default of STUDIO_MAIL_IMPORT_FILTER_SCAN. */
const DEFAULT_FILTER_SCAN = 5000;
/** Rows the filter failed on that a sample names, at most. */
const FAILURES_SHOWN = 3;

/** Rows of a file read to find the rows a filter keeps. */
export function filterScanRows(env: Record<string, string | undefined> = process.env): number {
    const n = envCap('STUDIO_MAIL_IMPORT_FILTER_SCAN', DEFAULT_FILTER_SCAN, env);
    return n > 0 ? n : DEFAULT_FILTER_SCAN;
}

/** The filter text of a setting, or '' when it has none. */
export function filterText(setting: { rowFilter?: unknown } | null | undefined): string {
    const text = setting?.rowFilter;
    return typeof text === 'string' && text.trim() ? text : '';
}

/** What the filter did to the rows read: with the filter text, so a screen knows which filter it was. */
export type SampleFilter =
    | { text: string; read: number; kept: number; errors: number; failures: FilterFailure[] }
    | { text: string; problem: string };

/**
 * The rows of a sample the filter keeps. `fields` (the table's fields, when there is a table)
 * lets a filter that reads `fields.<key>` see the rows as the table would get them. A filter
 * that cannot run keeps every row and says why.
 */
export function filterSampleRows(
    read: { header: unknown[]; rows: unknown[][] },
    setting: { rowFilter?: unknown; columns?: Record<string, string> },
    fields?: ImportField[],
): { rows: unknown[][]; filter?: SampleFilter } {
    const text = filterText(setting);
    if (!text) return { rows: read.rows };
    const problem = rowFilterProblem(text);
    if (problem) return { rows: read.rows, filter: { text, problem } };
    const filter = openRowFilter({ rowFilter: text }) as RowFilter;
    const byField = (): Obj[] => {
        if (!fields?.length) return read.rows.map(() => ({}));
        const table = { id: 'target', key: 'target', fields };
        return mapRows(read.rows, table, planColumns(read.header, table, setting.columns)).values;
    };
    const verdict = filter.judge(read.rows as Cells, read.header as Header, byField);
    return {
        rows: verdict.kept.map((i) => read.rows[i]),
        filter: { text, read: read.rows.length, kept: verdict.kept.length, errors: filter.errors(), failures: filter.failures().slice(0, FAILURES_SHOWN) },
    };
}
