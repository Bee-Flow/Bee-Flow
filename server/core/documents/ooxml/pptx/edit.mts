/**
 * The 'pptx.edit' worker job: text, formatting and pictures of a PowerPoint
 * presentation, all checked before anything changes, written as splices so
 * that every part and every byte the operations do not touch stays as it was.
 * Changes to one element by several operations (a box, a fill and a text
 * format of one shape) are merged and written once, in schema order.
 *
 *   args { operations: Op[], acknowledge?: ['signature_removed'] }   (a signed file, ../docx/signature.mts)
 *   text        replace_text, set_shape_text, set_notes                     ./textOps.mts
 *   formatting  format_text, set_fill_line                                  ./formatOps.mts
 *   shapes      set_geometry, copy_geometry, align, distribute, add_shape   ./shapeOps.mts
 *   tables      add_table                                                  ./tableOps.mts
 *   slides      set_background, set_slide_layout, set_theme                 ./slideOps.mts
 *   new slides  duplicate_slide, add_slide (a copy of a slide)               ./slideCopy.mts
 *   slide order move_slide, reorder_slides, delete_slide                    ./slideOrder.mts
 *   pictures    replace_picture, add_picture                                ./pictureOps.mts
 *
 * Shapes are named by ref ("s2/7") or by slides + match (./targets.mts); the
 * signatures are in ./opArgs.mts. Use a separate call to change slide order.
 * Chart and existing table data, masters and layouts are read-only. Every
 * operation reads the presentation as it was before this edit; when one is
 * refused, nothing is stored.
 *
 * Result (../docx/editPlan.mts) plus, after a formatting change, the review of
 * the changed slides (./editReview.mts): `after` (lines of the changed objects),
 * `issues` (new overlaps, off-slide shapes, likely overflow, low contrast) and
 * `changed` (refs).
 */
import { acknowledgements, EditPlan, operationsOf, type EditResult } from '../docx/editPlan.mts';
import { dropSignature, SIGNATURE_REMOVED, signatureState } from '../docx/signature.mts';
import { officeEditLimits, officeFormatLimits } from '../limits.mts';
import type { OoxmlPackage } from '../package.mts';
import type { Span } from '../xmlSpans.mts';
import { deckOf, type Deck } from './deck.mts';
import { newChanges, type OpHandler, type PptxEditContext } from './editContext.mts';
import { reviewEdit, type EditReview } from './editReview.mts';
import { formatText, setFillLine } from './formatOps.mts';
import { MediaPlanner, mediaIndex } from './media.mts';
import { openPptx } from './model.mts';
import { SIGNATURES } from './opArgs.mts';
import { addPicture, replacePicture } from './pictureOps.mts';
import { addShape, align, copyGeometry, distribute, setGeometry } from './shapeOps.mts';
import { addSlide, copyConflicts, duplicateSlide } from './slideCopy.mts';
import { setBackground, setSlideLayout, setTheme } from './slideOps.mts';
import { planSlideOrder, SLIDE_ORDER_OPS } from './slideOrder.mts';
import { addTable } from './tableOps.mts';
import { fitWarnings, replaceText, setNotes, setShapeText } from './textOps.mts';

export { findShape } from './textOps.mts';

const TEXT_OPS: ReadonlyMap<string, OpHandler> = new Map([['replace_text', replaceText], ['set_shape_text', setShapeText], ['set_notes', setNotes]]);

const FORMAT_OPS: ReadonlyMap<string, OpHandler> = new Map([
    ['format_text', formatText], ['set_fill_line', setFillLine], ['set_geometry', setGeometry], ['copy_geometry', copyGeometry],
    ['align', align], ['distribute', distribute], ['add_shape', addShape], ['set_background', setBackground],
    ['set_slide_layout', setSlideLayout], ['set_theme', setTheme], ['replace_picture', replacePicture], ['add_picture', addPicture], ['add_table', addTable],
]);

const SLIDE_OPS: ReadonlyMap<string, OpHandler> = new Map([['duplicate_slide', duplicateSlide], ['add_slide', addSlide], ['insert_slide', addSlide], ['copy_slide', duplicateSlide]]);

const NOT_POSSIBLE = new Set(['set_chart_data', 'set_table_data', 'set_table_cell', 'add_table_row']);
const MASTER_OPS = new Set(['edit_master', 'edit_layout', 'set_layout_placeholder', 'set_master_placeholder', 'format_master', 'format_layout']);
const ALIASES: Readonly<Record<string, string>> = Object.freeze({
    replace_image: 'replace_picture', set_image: 'replace_picture', insert_picture: 'add_picture', add_image: 'add_picture', insert_image: 'add_picture',
    set_font: 'format_text', format_shape: 'set_fill_line', move_shape: 'set_geometry', resize_shape: 'set_geometry', insert_shape: 'add_shape', add_text_box: 'add_shape',
});

function refusalFor(name: string, i: number): string {
    if (NOT_POSSIBLE.has(name)) return `Operation ${i}: ${name} is not possible here. Use add_table to insert a native table. Existing chart and table data cannot be changed.`;
    if (MASTER_OPS.has(name)) return `Operation ${i}: ${name} is not possible here: slide masters and layouts are not changed in this round. Change the slides themselves, all at once with "slides" and "match" (for example format_text {slides:"all", match:{role:"title"}, ...}).`;
    const alias = ALIASES[name];
    if (alias) return `Operation ${i}: "${name}" is not an operation for PowerPoint files; use ${alias}: ${SIGNATURES[alias]?.sig}. Example: ${SIGNATURES[alias]?.example}`;
    return `Operation ${i}: "${name}" is not an operation for PowerPoint files. The operations: ${[...TEXT_OPS.keys(), ...FORMAT_OPS.keys(), 'add_slide', 'duplicate_slide', ...SLIDE_ORDER_OPS].join(', ')}.`;
}

function runOperation(ctx: PptxEditContext, op: Record<string, unknown>, i: number): void {
    const name = String(op.op);
    ctx.plan.opNames.set(i, name);
    const handler = TEXT_OPS.get(name) ?? FORMAT_OPS.get(name) ?? SLIDE_OPS.get(name);
    if (!handler) {
        ctx.plan.fail(refusalFor(name, i), i);
        return;
    }
    const outcome = handler(ctx, op, i);
    if (typeof outcome === 'string') ctx.plan.applied.push({ i, op: name, summary: outcome });
    else if ('error' in outcome) ctx.plan.fail(outcome.error, i);
    else {
        const refs = outcome.refs?.length ? { refs: outcome.refs.slice(0, 12) } : {};
        ctx.plan.applied.push({ i, op: name, summary: outcome.summary, ...refs, ...(outcome.paragraphs?.length ? { paragraphs: outcome.paragraphs } : {}) });
    }
}

export type PptxEditResult = EditResult & Partial<EditReview>;

export interface PptxEditOutcome {
    result: PptxEditResult;
    changed: boolean;
    /** Changed spans per part, as offsets into the part's original text (for tests and logs). */
    spans: Record<string, Span[]>;
}

export interface PptxEditOptions {
    /** sha256 -> part of the pictures the package holds (mediaIndex), so a picture is not stored twice. */
    media?: ReadonlyMap<string, string>;
}

const refused = (result: EditResult): PptxEditOutcome => ({ result, changed: false, spans: {} });

/** The parts the edit splices so far (added splices, text replacements, element patches). */
function changedParts(plan: EditPlan): Set<string> {
    const parts = new Set(plan.splices.keys());
    for (const entry of plan.replacements.values()) parts.add(entry.part);
    for (const [part] of plan.patches.splices()) parts.add(part);
    return parts;
}

/** Plan and apply the edit (synchronous; editPptx also knows the package's pictures). */
export function applyPptxEdit(pkg: OoxmlPackage, args: unknown, options: PptxEditOptions = {}): PptxEditOutcome {
    const { ops, errors } = operationsOf(args, officeEditLimits().maxOps);
    if (errors.length) return refused({ ok: false, errors });
    const model = openPptx(pkg);
    const formatting = ops.some((op) => FORMAT_OPS.has(String(op.op)));
    let deck: Deck | undefined;
    const plan = new EditPlan();
    const ctx: PptxEditContext = {
        model, plan, lengths: new Map(), media: new MediaPlanner(pkg, plan, options.media), changes: newChanges(), nextIds: new Map(),
        limits: officeFormatLimits(), docs: new Map(),
        get deck(): Deck { deck ??= deckOf(model); return deck; },
    };
    const signature = signatureState(pkg, acknowledgements(args));
    if (signature.refusal) return refused({ ok: false, errors: [{ message: signature.refusal }] });
    if (ops.some((op) => SLIDE_ORDER_OPS.has(String(op.op)))) {
        if (ops.every((op) => SLIDE_ORDER_OPS.has(String(op.op)))) planSlideOrder(ctx, ops);
        else plan.fail('Apply slide moves and deletions in their own office_edit call, then inspect the new slide numbers before editing their content.');
    } else ops.forEach((op, n) => runOperation(ctx, op, n + 1));
    for (const sentence of copyConflicts(ctx, changedParts(plan))) plan.fail(sentence);
    if (plan.errors.length || !plan.prepare()) return refused(plan.result());
    fitWarnings(ctx);
    const before = formatting ? ctx.deck : undefined;
    const spans = plan.finish(pkg);
    const changed = Object.keys(spans).length > 0 || plan.actions.length > 0;
    if (changed && signature.signed) {
        dropSignature(pkg);
        plan.warn(SIGNATURE_REMOVED);
    }
    return { result: withReview(pkg, ctx, plan.result(), changed, before), changed, spans };
}

/**
 * The result with what a formatting edit did (./editReview.mts) when it changed slides; a text-only
 * edit is not reviewed, but the shapes whose text it set are still what the preview outlines.
 */
function withReview(pkg: OoxmlPackage, ctx: PptxEditContext, result: PptxEditResult, changed: boolean, before: Deck | undefined): PptxEditResult {
    if (!changed || !result.ok) return result;
    if (before && ctx.changes.slides.size) return { ...result, ...reviewEdit(pkg, before, ctx.changes) };
    return ctx.changes.refs.size ? { ...result, changed: [...ctx.changes.refs] } : result;
}

const hasImage = (args: unknown): boolean => {
    const ops = args && typeof args === 'object' ? (args as { operations?: unknown }).operations : undefined;
    return Array.isArray(ops) && ops.some((op) => op && typeof op === 'object' && (op as { image?: unknown }).image !== undefined);
};

/** applyPptxEdit after reading which pictures the package already holds, when the edit adds one. */
export async function editPptx(pkg: OoxmlPackage, args: unknown): Promise<PptxEditOutcome> {
    return applyPptxEdit(pkg, args, hasImage(args) ? { media: await mediaIndex(pkg) } : {});
}

export async function run(pkg: OoxmlPackage, args: unknown): Promise<{ result: PptxEditResult; changed: boolean }> {
    const { result, changed } = await editPptx(pkg, args);
    return { result, changed };
}
