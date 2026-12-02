/**
 * The 'xlsx.edit' worker job: a list of operations applied to a workbook, all or
 * nothing. Every operation is checked and applied to a draft of the part texts;
 * when one is refused, nothing reaches the package and the result says which
 * operation and why, in a plain sentence.
 *
 *   run(pkg, { operations: [{ op: 'set_cells', ... }, ...], acknowledge?: ['protected_sheet'] })
 *     -> { result: { ok: true, applied: [{ i, op, refs?, summary }], warnings, notChanged: [], recalcOnOpen,
 *                    after: [lines], changed: [refs], issues: [{ ref, kind, detail }] }, changed: true }
 *     -> { result: { ok: false, errors: [{ i?, message }] }, changed: false }
 *   applyXlsxEdits(pkg, args, { media? })   the same, plus the changed spans per part (for tests)
 *
 * Operations count from 1, as in the Word and PowerPoint edits. A refusal about an operation's
 * arguments carries the operation's signature and an example (./opSignatures.mts). `after`,
 * `changed` and `issues` come from ./editReview.mts. An operation with an image (insert_picture)
 * first reads which pictures the package already holds, so a picture is stored once.
 *
 * The operations and their arguments are listed in ./operations.mts.
 */
import { exceeds, officeEditLimits } from '../limits.mts';
import { mediaIndex } from '../pptx/media.mts';
import type { OoxmlPackage } from '../package.mts';
import { XlsxArgError, XlsxEditContext, XlsxRefusal, type OpOutcome, type XlsxIssue } from './editContext.mts';
import { reviewXlsxEdit } from './editReview.mts';
import { withSignature } from './opSignatures.mts';
import { OPERATIONS, refusalFor } from './operations.mts';

export interface AppliedOperation {
    i: number;
    op: string;
    summary: string;
    refs?: string[];
}

export interface XlsxEditError {
    i?: number;
    message: string;
}

export type XlsxEditResult =
    | {
        ok: true; applied: AppliedOperation[]; warnings: string[]; notChanged: []; recalcOnOpen: boolean;
        after: string[]; changed: string[]; issues: XlsxIssue[];
    }
    | { ok: false; errors: XlsxEditError[] };

export interface XlsxEditArgs {
    operations?: unknown;
    acknowledge?: unknown;
}

type Outcome = { result: XlsxEditResult; changed: boolean; spans: Record<string, Array<{ start: number; end: number }>> };

function refused(errors: XlsxEditError[]): Outcome {
    return { result: { ok: false, errors }, changed: false, spans: {} };
}

function listOf(args: XlsxEditArgs): unknown[] | string {
    if (!Array.isArray(args.operations) || !args.operations.length) return 'Give at least one operation.';
    const { maxOps } = officeEditLimits();
    if (exceeds(args.operations.length, maxOps)) return `One edit can hold at most ${maxOps} operations; split the change into smaller edits.`;
    return args.operations;
}

const opName = (raw: unknown): string => (raw && typeof raw === 'object' ? String((raw as { op?: unknown }).op ?? '') : '');

function runOne(ctx: XlsxEditContext, raw: unknown): OpOutcome {
    const op = opName(raw);
    const handler = Object.hasOwn(OPERATIONS, op) ? OPERATIONS[op] : undefined;
    if (!handler) throw new XlsxRefusal(refusalFor(op));
    return handler(ctx, raw as Record<string, unknown>);
}

/** "Operation 2 (format_range): <sentence>", with the signature when the arguments were wrong. */
function refusalMessage(i: number, op: string, err: XlsxRefusal): string {
    const known = Object.hasOwn(OPERATIONS, op);
    const sentence = err instanceof XlsxArgError && known ? withSignature(op, err.message) : err.message;
    return known ? `Operation ${i} (${op}): ${sentence}` : `Operation ${i}: ${sentence}`;
}

export function applyXlsxEdits(pkg: OoxmlPackage, args: XlsxEditArgs = {}, options: { media?: ReadonlyMap<string, string> } = {}): Outcome {
    if (pkg.format.family !== 'spreadsheet') return refused([{ message: 'This file is not an Excel workbook.' }]);
    const list = listOf(args);
    if (typeof list === 'string') return refused([{ message: list }]);
    const acknowledge = Array.isArray(args.acknowledge) ? args.acknowledge.filter((a): a is string => typeof a === 'string') : [];
    const ctx = new XlsxEditContext(pkg, acknowledge, options.media);
    const applied: AppliedOperation[] = [];
    const outcomes: OpOutcome[] = [];
    const warnings: string[] = [];
    for (let n = 0; n < list.length; n += 1) {
        const i = n + 1;
        try {
            const outcome = runOne(ctx, list[n]);
            outcomes.push(outcome);
            applied.push({ i, op: opName(list[n]), summary: outcome.summary, ...(outcome.refs?.length ? { refs: outcome.refs.slice(0, 12) } : {}) });
            warnings.push(...(outcome.warnings ?? []));
        } catch (err) {
            if (!(err instanceof XlsxRefusal)) throw err;
            return refused([{ i, message: refusalMessage(i, opName(list[n]), err) }]);
        }
    }
    const recalculated = ctx.finish();
    const review = reviewXlsxEdit(ctx.draft, outcomes, recalculated);
    const spans = ctx.draft.spans();
    ctx.draft.commit();
    return {
        result: { ok: true, applied, warnings: [...new Set(warnings)], notChanged: [], recalcOnOpen: ctx.recalc, ...review },
        changed: ctx.draft.changed,
        spans,
    };
}

const hasImage = (args: XlsxEditArgs): boolean => Array.isArray(args.operations)
    && args.operations.some((op) => op && typeof op === 'object' && (op as { image?: unknown }).image !== undefined);

export async function run(pkg: OoxmlPackage, args: unknown): Promise<{ result: XlsxEditResult; changed: boolean }> {
    const a = (args ?? {}) as XlsxEditArgs;
    const media = hasImage(a) ? await mediaIndex(pkg) : undefined;
    const { result, changed } = applyXlsxEdits(pkg, a, media ? { media } : {});
    return { result, changed };
}
