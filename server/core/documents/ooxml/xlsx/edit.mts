/**
 * The 'xlsx.edit' worker job: a list of operations applied to a workbook, all or
 * nothing. Every operation is checked and applied to a draft of the part texts;
 * when one is refused, nothing reaches the package and the result says which
 * operation and why, in a plain sentence.
 *
 *   run(pkg, { operations: [{ op: 'set_cells', ... }, ...], acknowledge?: ['protected_sheet'] })
 *     -> { result: { ok: true, applied: [{ i, op, summary }], warnings, recalcOnOpen }, changed: true }
 *     -> { result: { ok: false, refused: { i, op, message }, applied: [] }, changed: false }
 *   applyXlsxEdits(pkg, args)   the same, plus the changed spans per part (for tests)
 *
 * The operations and their arguments are listed in ./operations.mts.
 */
import { exceeds, officeEditLimits } from '../limits.mts';
import type { OoxmlPackage } from '../package.mts';
import { XlsxEditContext, XlsxRefusal } from './editContext.mts';
import { OPERATIONS, refusalFor } from './operations.mts';

export interface AppliedOperation {
    i: number;
    op: string;
    summary: string;
}

export type XlsxEditResult =
    | { ok: true; applied: AppliedOperation[]; warnings: string[]; recalcOnOpen: boolean }
    | { ok: false; refused: { i: number; op: string; message: string }; applied: [] };

export interface XlsxEditArgs {
    operations?: unknown;
    acknowledge?: unknown;
}

function refused(i: number, op: string, message: string): { result: XlsxEditResult; changed: false; spans: Record<string, never> } {
    return { result: { ok: false, refused: { i, op, message }, applied: [] }, changed: false, spans: {} };
}

function listOf(args: XlsxEditArgs): unknown[] | string {
    if (!Array.isArray(args.operations) || !args.operations.length) return 'Give at least one operation.';
    const { maxOps } = officeEditLimits();
    if (exceeds(args.operations.length, maxOps)) return `One edit can hold at most ${maxOps} operations; split the change into smaller edits.`;
    return args.operations;
}

function runOne(ctx: XlsxEditContext, raw: unknown): { op: string; outcome: ReturnType<(typeof OPERATIONS)[string]> } {
    const op = raw && typeof raw === 'object' ? String((raw as { op?: unknown }).op ?? '') : '';
    const handler = Object.hasOwn(OPERATIONS, op) ? OPERATIONS[op] : undefined;
    if (!handler) throw new XlsxRefusal(refusalFor(op));
    return { op, outcome: handler(ctx, raw as Record<string, unknown>) };
}

export function applyXlsxEdits(pkg: OoxmlPackage, args: XlsxEditArgs = {}): { result: XlsxEditResult; changed: boolean; spans: Record<string, Array<{ start: number; end: number }>> } {
    if (pkg.format.family !== 'spreadsheet') return refused(0, '', 'This file is not an Excel workbook.');
    const list = listOf(args);
    if (typeof list === 'string') return refused(0, '', list);
    const acknowledge = Array.isArray(args.acknowledge) ? args.acknowledge.filter((a): a is string => typeof a === 'string') : [];
    const ctx = new XlsxEditContext(pkg, acknowledge);
    const applied: AppliedOperation[] = [];
    const warnings: string[] = [];
    for (let i = 0; i < list.length; i += 1) {
        try {
            const { op, outcome } = runOne(ctx, list[i]);
            applied.push({ i, op, summary: outcome.summary });
            warnings.push(...(outcome.warnings ?? []));
        } catch (err) {
            if (!(err instanceof XlsxRefusal)) throw err;
            const op = String((list[i] as { op?: unknown } | null)?.op ?? '');
            return refused(i, op, err.message);
        }
    }
    ctx.finish();
    const spans = ctx.draft.spans();
    ctx.draft.commit();
    return { result: { ok: true, applied, warnings: [...new Set(warnings)], recalcOnOpen: ctx.recalc }, changed: ctx.draft.changed, spans };
}

export function run(pkg: OoxmlPackage, args: unknown): { result: XlsxEditResult; changed: boolean } {
    const { result, changed } = applyXlsxEdits(pkg, (args ?? {}) as XlsxEditArgs);
    return { result, changed };
}
