/**
 * Deterministic plan only: no file redemption and no model call. Keep rows
 * intact. An item too big even by itself remains an explicit omission.
 * IDs can be carried next to the corresponding result in a loop.
 */
import { documentId, rowSource } from './aiSourceReport.mts';

type Obj = Record<string, unknown>;
type Plan = {
    fileBatches: { files: Obj[]; sourceIds: string[] }[];
    rowBatches: { rows: unknown[]; sourceIds: string[] }[];
    omitted: { index: number; sourceId: string; reason: string }[];
    atRowLimit: boolean;
    fileRowsAtLimit: boolean;
    fileReadFailed: boolean;
    contextReadFailed: boolean;
};

function packRows(plan: Plan, rows: unknown[], maxChars: number) {
    let batch = { rows: [] as unknown[], sourceIds: [] as string[] };
    let used = 2;
    for (const [index, row] of rows.entries()) {
        const id = rowSource(row);
        const length = JSON.stringify(row ?? null).length;
        if (length + 2 > maxChars) {
            plan.omitted.push({ index, sourceId: id, reason: 'row_too_large' });
            continue;
        }
        if (used + length + 1 > maxChars && batch.rows.length) {
            plan.rowBatches.push(batch);
            batch = { rows: [], sourceIds: [] };
            used = 2;
        }
        used += length + (batch.rows.length ? 1 : 0);
        batch.rows.push(row);
        batch.sourceIds.push(id);
    }
    if (batch.rows.length) plan.rowBatches.push(batch);
}

type Options = {
    maxChars: number; textBatch: number; mode?: string;
    atRowLimit: boolean; fileRowsAtLimit: boolean; fileReadFailed: boolean; contextReadFailed: boolean;
};

export function planBatches(files: Obj[], context: unknown, opts: Options): Plan {
    const { atRowLimit, fileRowsAtLimit, fileReadFailed, contextReadFailed } = opts;
    const plan: Plan = { fileBatches: [], rowBatches: [], omitted: [], atRowLimit, fileRowsAtLimit, fileReadFailed, contextReadFailed };
    // A picture or native PDF may consume an entire request. In text
    // mode the worst-case extracted prefixes of a batch fit together.
    const count = opts.mode === 'text' ? Math.max(1, opts.textBatch) : 1;
    for (let i = 0; i < files.length; i += count) {
        const batch = files.slice(i, i + count);
        plan.fileBatches.push({ files: batch, sourceIds: batch.map(documentId) });
    }
    if (context == null || contextReadFailed) return plan;
    if (!Array.isArray(context)) throw Object.assign(new Error('Batch planning needs promptContext to be a list of rows.'), { status: 400 });
    packRows(plan, context, opts.maxChars);
    return plan;
}
