/**
 * The 'pptx.edit' worker job: text changes in a PowerPoint presentation, all
 * checked before anything changes, written as splices so that every part and
 * every byte the operations do not touch stays as it was. Masters and layouts
 * are never edited.
 *
 *   args { operations: Op[], acknowledge?: ['signature_removed'] }   (a signed file, ../docx/signature.mts)
 *   Op = { op: 'replace_text', find, replace, matchCase?, wholeWord?, scope?: 'slides' | 'notes' | 'all' }
 *      | { op: 'set_shape_text', slide, shape (id or name), paragraphs: string[] }   (or text, one paragraph per line)
 *      | { op: 'set_notes', slide, text }
 *
 * Slides are numbered from 1 in the order the presentation shows them. Every
 * operation reads the presentation as it was before this edit. The result is
 * described in ../docx/editPlan.mts; a shape whose text grows a lot while its
 * box shrinks text to fit or does not grow gets a warning.
 */
import { acknowledgements, countField, EditPlan, operationsOf, textField, type EditResult } from '../docx/editPlan.mts';
import { replaceAcross, replaceArgs, replaceSummary, type SearchParagraph } from '../docx/replaceText.mts';
import { dropSignature, SIGNATURE_REMOVED, signatureState } from '../docx/signature.mts';
import { officeEditLimits } from '../limits.mts';
import type { OoxmlPackage } from '../package.mts';
import type { Span } from '../xmlSpans.mts';
import { openPptx, type PptxModel, type PptxShape, type PptxSlide } from './model.mts';
import { planNotes } from './notes.mts';
import { newTextBody, paragraphSplices, textBlocker, textLength } from './shapeText.mts';

interface Context {
    model: PptxModel;
    plan: EditPlan;
    /** New text length of shapes whose whole text was set. */
    lengths: Map<PptxShape, number>;
}

type Handler = (ctx: Context, op: Record<string, unknown>, i: number) => string | { error: string };

const NOT_POSSIBLE = new Set([
    'add_slide', 'duplicate_slide', 'delete_slide', 'move_slide', 'reorder_slides', 'replace_image', 'set_image',
    'set_chart_data', 'set_table_data', 'set_table_cell', 'add_table_row', 'edit_master', 'edit_layout',
]);

function slideOf(ctx: Context, op: Record<string, unknown>, i: number): PptxSlide | { error: string } {
    const n = countField(op, 'slide', i);
    if (typeof n !== 'number') return n;
    const slide = ctx.model.slides[n - 1];
    const total = ctx.model.slides.length;
    return slide ?? { error: `There is no slide ${n}; this presentation has ${total} slide${total === 1 ? '' : 's'}.` };
}

function shapeList(slide: PptxSlide): string {
    return slide.shapes.slice(0, 12).map((s) => `"${s.name}" (id ${s.id})`).join(', ');
}

export function findShape(slide: PptxSlide, ref: unknown): PptxShape | { error: string } {
    const key = typeof ref === 'number' ? String(ref) : typeof ref === 'string' ? ref.trim() : '';
    if (!key) return { error: 'A shape is needed: its id or its name, from the slides view of the presentation.' };
    const byId = slide.shapes.filter((s) => s.id === key);
    const byName = slide.shapes.filter((s) => s.name === key);
    const loose = slide.shapes.filter((s) => s.name.toLowerCase() === key.toLowerCase());
    const found = byId.length ? byId : byName.length ? byName : loose;
    if (found.length === 1) return found[0] as PptxShape;
    if (found.length > 1) return { error: `Slide ${slide.number} has ${found.length} shapes named "${key}"; name one by its id: ${found.map((s) => s.id).join(', ')}.` };
    return { error: `Slide ${slide.number} has no shape "${key}". Its shapes: ${shapeList(slide) || 'none'}.` };
}

function notTextSentence(slide: PptxSlide, shape: PptxShape): string {
    const name = `Shape "${shape.name}" on slide ${slide.number}`;
    if (shape.kind === 'table') return `${name} is a table; table data cannot be changed here yet. Use replace_text to change words in it.`;
    if (shape.kind === 'chart') return `${name} is a chart; chart data cannot be changed here.`;
    if (shape.kind === 'picture' || shape.kind === 'media') return `${name} is a picture or media clip; it cannot be replaced here yet.`;
    return `${name} holds no text that can be set.`;
}

function textsOf(op: Record<string, unknown>, i: number): string[] | { error: string } {
    if (Array.isArray(op.paragraphs) && op.paragraphs.every((p) => typeof p === 'string')) return op.paragraphs as string[];
    if (typeof op.text === 'string') return op.text.split('\n');
    return { error: `Operation ${i} (set_shape_text) needs "paragraphs" as a list of texts, one per paragraph.` };
}

const setShapeText: Handler = (ctx, op, i) => {
    const slide = slideOf(ctx, op, i);
    if ('error' in slide) return slide;
    const shape = findShape(slide, op.shape);
    if ('error' in shape) return shape;
    if (shape.kind !== 'text') return { error: notTextSentence(slide, shape) };
    const texts = textsOf(op, i);
    if ('error' in texts) return texts;
    const blocker = textBlocker(shape.paragraphs);
    if (blocker) return { error: `Shape "${shape.name}" on slide ${slide.number} ${blocker}, so its text cannot be replaced as a whole. Use replace_text to change words in it.` };
    const label = `slide ${slide.number}, shape "${shape.name}"`;
    for (const el of [shape.el, ...shape.paragraphs.map((p) => p.paragraph)]) {
        const conflict = ctx.plan.claim(el, i, label);
        if (conflict) return { error: conflict };
    }
    const source = slide.doc.source;
    ctx.plan.add(slide.part, shape.txBody ? paragraphSplices(source, shape.txBody, texts, shape.paragraphs) : [newTextBody(source, shape, texts)]);
    ctx.lengths.set(shape, textLength(texts));
    return `Set the text of slide ${slide.number}, shape "${shape.name}".`;
};

function slideParagraphs(slide: PptxSlide): SearchParagraph[] {
    const source = slide.doc.source;
    return slide.shapes.flatMap((shape) => [
        ...shape.paragraphs.map((pt) => ({ part: slide.part, source, pt, where: `slide ${slide.number}, shape "${shape.name}"` })),
        ...(shape.cells ?? []).flat(2).map((pt) => ({ part: slide.part, source, pt, where: `slide ${slide.number}, table "${shape.name}"` })),
    ]);
}

function notesParagraphs(slide: PptxSlide): SearchParagraph[] {
    const notes = slide.notes;
    if (!notes) return [];
    return notes.shapes.flatMap((shape) => shape.paragraphs.map((pt) => ({ part: notes.part, source: notes.doc.source, pt, where: `the notes of slide ${slide.number}` })));
}

const replaceText: Handler = (ctx, op, i) => {
    const args = replaceArgs(op, i);
    if ('error' in args) return args;
    const scope = typeof op.scope === 'string' ? op.scope : 'all';
    if (!['slides', 'notes', 'all'].includes(scope)) return { error: `Operation ${i} (replace_text) has scope "${scope}"; use slides, notes or all.` };
    const paragraphs = ctx.model.slides.flatMap((slide) => [
        ...(scope !== 'notes' ? slideParagraphs(slide) : []),
        ...(scope !== 'slides' ? notesParagraphs(slide) : []),
    ]);
    return replaceSummary(args, replaceAcross(ctx.plan, i, paragraphs, args));
};

const setNotes: Handler = (ctx, op, i) => {
    const slide = slideOf(ctx, op, i);
    if ('error' in slide) return slide;
    const text = textField(op, 'text', i, { allowEmpty: true });
    if (typeof text !== 'string') return text;
    return planNotes(ctx.model, ctx.plan, slide, text, i);
};

const HANDLERS: ReadonlyMap<string, Handler> = new Map([['replace_text', replaceText], ['set_shape_text', setShapeText], ['set_notes', setNotes]]);

function runOperation(ctx: Context, op: Record<string, unknown>, i: number): void {
    const name = String(op.op);
    const handler = HANDLERS.get(name);
    if (!handler) {
        ctx.plan.fail(NOT_POSSIBLE.has(name)
            ? `Operation ${i}: ${name} is not possible here. Slides cannot be added, duplicated, deleted or reordered, and pictures, charts, tables, masters and layouts cannot be changed; text in shapes and speaker notes can.`
            : `Operation ${i}: "${name}" is not an operation for PowerPoint files. Use replace_text, set_shape_text or set_notes.`, i);
        return;
    }
    const outcome = handler(ctx, op, i);
    if (typeof outcome === 'string') ctx.plan.applied.push({ i, op: name, summary: outcome });
    else ctx.plan.fail(outcome.error, i);
}

function newLength(ctx: Context, shape: PptxShape): number {
    const set = ctx.lengths.get(shape);
    if (set !== undefined) return set;
    let n = 0;
    for (const pt of shape.paragraphs) {
        n += pt.text.length;
        for (const r of ctx.plan.replacements.get(pt.paragraph)?.items ?? []) n += r.text.length - (r.end - r.start);
    }
    return n;
}

function fitWarnings(ctx: Context): void {
    for (const slide of ctx.model.slides) {
        for (const shape of slide.shapes.filter((s) => s.kind === 'text' && s.autofit !== 'grow')) {
            const before = textLength(shape.paragraphs.map((p) => p.text));
            const after = newLength(ctx, shape);
            if (before === 0 || after < before * 1.25 || after - before < 8) continue;
            const grew = `Slide ${slide.number}, "${shape.name}": the text is ${Math.round(((after - before) / before) * 100)}% longer`;
            const tail = shape.autofit === 'shrink' ? '. PowerPoint shrinks text to fit this box, so it may come out smaller; check the slide.'
                : shape.autofit === 'none' ? ' and this box does not grow with its text; check that it still fits.' : '; check that it still fits on the slide.';
            ctx.plan.warn(`${grew}${tail}`);
        }
    }
}

export interface PptxEditOutcome {
    result: EditResult;
    changed: boolean;
    /** Changed spans per part, as offsets into the part's original text (for tests and logs). */
    spans: Record<string, Span[]>;
}

export function applyPptxEdit(pkg: OoxmlPackage, args: unknown): PptxEditOutcome {
    const { ops, errors } = operationsOf(args, officeEditLimits().maxOps);
    if (errors.length) return { result: { ok: false, errors }, changed: false, spans: {} };
    const ctx: Context = { model: openPptx(pkg), plan: new EditPlan(), lengths: new Map() };
    const signature = signatureState(pkg, acknowledgements(args));
    if (signature.refusal) return { result: { ok: false, errors: [{ message: signature.refusal }] }, changed: false, spans: {} };
    ops.forEach((op, n) => runOperation(ctx, op, n + 1));
    if (ctx.plan.errors.length) return { result: ctx.plan.result(), changed: false, spans: {} };
    fitWarnings(ctx);
    const spans = ctx.plan.finish(pkg);
    const changed = Object.keys(spans).length > 0 || ctx.plan.actions.length > 0;
    if (changed && signature.signed) {
        dropSignature(pkg);
        ctx.plan.warn(SIGNATURE_REMOVED);
    }
    return { result: ctx.plan.result(), changed, spans };
}

export function run(pkg: OoxmlPackage, args: unknown): { result: EditResult; changed: boolean } {
    const { result, changed } = applyPptxEdit(pkg, args);
    return { result, changed };
}
