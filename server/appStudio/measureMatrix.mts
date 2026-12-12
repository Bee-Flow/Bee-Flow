/**
 * The batch read `measureMatrix` of a report screen: measures laid out with fields down the side and
 * across the top (core/dataEngine/measures/matrix.mts has the layout and the rules of the totals).
 *
 *   runMeasureMatrix(ctx, read, { deps }) -> the matrix, one answer, or a MeasureQueryError (422)
 *
 * Every number comes from runMeasureRead, so it is a measure read like any other: the viewer's role
 * and row rules are on every table the statement scans, a hidden measure or field is refused as it
 * is there, the screen's filters follow as they do there, and the answer is cached per viewer scope
 * under a key that holds the statement (so the layout of the matrix is in it). The reads of one
 * matrix are the cells and the totals: at most 3 + 2 per subtotal level statements.
 *
 * A matrix is never drawn in part: a read that was cut at the row cap of the engine, or a layout
 * with more cells than STUDIO_REPORT_MATRIX_MAX_CELLS, is refused with a sentence.
 */

import { MeasureQueryError } from '../core/dataEngine/measures/measureCompiler.mts';
import { assembleMatrix, byWithAliases, readLayout, type MatrixAnswer, type MatrixLayout, type Slice, type Split } from '../core/dataEngine/measures/matrix.mts';
import { runMeasureRead, type MeasureAnswer, type MeasureReadCtx, type MeasureReadDeps } from './measureRead.mts';

type Obj = Record<string, unknown>;

export type MatrixResult = MatrixAnswer & { asOf: string; cached: boolean; omitted: string[]; contextSkipped?: string[] };

/** What every read of the matrix shares: the measures and what narrows them. */
function sharedOf(read: Obj, layout: MatrixLayout): Obj {
    const out: Obj = { kind: 'measures', measures: layout.measures };
    for (const key of ['filters', 'params', 'range', 'context'] as const) if (read[key] !== undefined && read[key] !== null) out[key] = read[key];
    return out;
}

const splitOf = (answer: MeasureAnswer, key: string, fallback: string): Split => {
    const col = answer.columns.find((c) => c.key === key);
    return { key, kind: 'by', name: col?.name ?? fallback, ...(col?.level ? { level: col.level } : {}) };
};

/** Run the reads of a matrix for the viewer in `ctx`. */
export async function runMeasureMatrix(ctx: MeasureReadCtx, read: Obj, opts: { deps?: MeasureReadDeps } = {}): Promise<MatrixResult> {
    const layout = readLayout(read);
    const base = sharedOf(read, layout);
    const rowBy = byWithAliases(layout.rows, 'r');
    const colBy = byWithAliases(layout.columns, 'c');
    const run = async (by: Obj[]): Promise<MeasureAnswer> => {
        const answer = await runMeasureRead(ctx, { ...base, by, limit: 1_000_000_000 }, { deps: opts.deps });
        if (answer.truncated) throw new MeasureQueryError('This matrix has more groups than one read can hold. Narrow it with a filter or use fewer fields.', 'matrix_too_large');
        return answer;
    };

    const cells = await run([...rowBy, ...colBy]);
    const measureColumns = cells.columns.filter((c) => c.kind === 'measure') as unknown as Obj[];
    const slice = (a: MeasureAnswer | null): Slice | null => (a ? { rows: a.rows } : null);
    const wantsTotals = layout.totals;
    const hasColumns = colBy.length > 0;

    // The totals are reads of their own (a share over a row is the share of that row), run one after the other: one read at a time per request.
    const rowTotals = wantsTotals && hasColumns ? await run(rowBy) : null;
    const columnTotals = wantsTotals && hasColumns ? await run(colBy) : null;
    const grand = wantsTotals ? await run([]) : null;
    const subtotalCells: Array<{ level: number; cells: Slice; totals: Slice | null }> = [];
    if (layout.subtotals) {
        for (let level = 1; level < rowBy.length; level += 1) {
            const prefix = rowBy.slice(0, level);
            const withColumns = await run([...prefix, ...colBy]);
            subtotalCells.push({ level, cells: { rows: withColumns.rows }, totals: wantsTotals && hasColumns ? slice(await run(prefix)) : null });
        }
    }

    const rowFields = rowBy.map((_, i) => splitOf(cells, `r${i}`, `r${i}`));
    const columnFields = colBy.map((_, i) => splitOf(cells, `c${i}`, `c${i}`));
    const answer = assembleMatrix({
        layout, measureColumns, rowFields, columnFields, cells: { rows: cells.rows }, subtotalCells,
        rowTotals: slice(rowTotals), columnTotals: slice(columnTotals), grand: slice(grand),
    });
    return {
        ...answer, asOf: cells.asOf, cached: cells.cached, omitted: cells.omitted,
        ...(cells.contextSkipped !== undefined ? { contextSkipped: cells.contextSkipped } : {}),
    };
}
