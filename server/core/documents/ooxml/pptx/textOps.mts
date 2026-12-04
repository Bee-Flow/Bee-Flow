/**
 * The text operations of pptx.edit, written as splices on the slide and notes
 * parts:
 *
 *   replace_text    { find, replace, matchCase?, wholeWord?, scope?: 'slides' | 'notes' | 'all' }
 *   set_shape_text  { slide, shape (id or name), paragraphs: string[] }   (or text, one paragraph per line)
 *   set_notes       { slide, text }
 *
 * A shape whose text grows a lot while its box shrinks text to fit or does not
 * grow gets a warning (fitWarnings).
 *
 * replace_text and set_shape_text name the slide paragraphs whose text they change ("s2/7!p3", `paragraphs` of
 * the applied operation), so the selection guard can hold an edit to a clicked bullet.
 */
import { countField, textField } from '../docx/editPlan.mts';
import { replaceAcross, replaceArgs, replaceSummary, type SearchParagraph } from '../docx/replaceText.mts';
import type { OpHandler, PptxEditContext } from './editContext.mts';
import type { PptxShape, PptxSlide } from './model.mts';
import { planNotes } from './notes.mts';
import { newTextBody, paragraphSplices, textBlocker, textLength } from './shapeText.mts';

function slideOf(ctx: PptxEditContext, op: Record<string, unknown>, i: number): PptxSlide | { error: string } {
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
    const form = key.includes('/') ? ` A ref such as "s${slide.number}/7" names slide ${slide.number} shape 7; "shape" takes that ref, the id ("7") or the name.` : '';
    return { error: `Slide ${slide.number} has no shape "${key}". Its shapes: ${shapeList(slide) || 'none'}.${form}` };
}

function notTextSentence(slide: PptxSlide, shape: PptxShape): string {
    const name = `Shape "${shape.name}" on slide ${slide.number}`;
    if (shape.kind === 'table') return `${name} is a table; table data cannot be changed here yet. Use replace_text to change words in it.`;
    if (shape.kind === 'chart') return `${name} is a chart; chart data cannot be changed here.`;
    if (shape.kind === 'picture') return `${name} is a picture; use replace_picture to change it.`;
    if (shape.kind === 'media') return `${name} is a media clip; it cannot be replaced here.`;
    return `${name} holds no text that can be set.`;
}

function textsOf(op: Record<string, unknown>, i: number): string[] | { error: string } {
    if (Array.isArray(op.paragraphs) && op.paragraphs.every((p) => typeof p === 'string')) return op.paragraphs as string[];
    if (typeof op.text === 'string') return op.text.split('\n');
    return { error: `Operation ${i} (set_shape_text) needs "paragraphs" as a list of texts, one per paragraph.` };
}

export const setShapeText: OpHandler = (ctx, op, i) => {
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
    const paragraphs = changedParagraphs(shape.paragraphs.map((p) => p.text), texts).map((n) => `s${slide.number}/${shape.id}!p${n}`);
    ctx.plan.add(slide.part, shape.txBody ? paragraphSplices(source, shape.txBody, texts, shape.paragraphs) : [newTextBody(source, shape, texts)]);
    ctx.lengths.set(shape, textLength(texts));
    ctx.changes.refs.add(`s${slide.number}/${shape.id}`);
    return { summary: `Set the text of slide ${slide.number}, shape "${shape.name}".`, paragraphs };
};

/**
 * The paragraphs (numbered from 1, in the text before) a rewrite changes: what lies between the unchanged paragraphs
 * at the start and at the end. Paragraphs only added are counted at the paragraph they follow (or the first).
 */
export function changedParagraphs(before: readonly string[], after: readonly string[]): number[] {
    let head = 0;
    while (head < before.length && head < after.length && before[head] === after[head]) head += 1;
    let tail = 0;
    while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
    const last = before.length - tail;
    if (last > head) return Array.from({ length: last - head }, (_, k) => head + k + 1);
    return after.length > before.length ? [Math.max(head, 1)] : [];
}

type SlideParagraph = SearchParagraph & { paragraphRef?: string };

function slideParagraphs(slide: PptxSlide): SlideParagraph[] {
    const source = slide.doc.source;
    return slide.shapes.flatMap((shape) => [
        ...shape.paragraphs.map((pt, k) => ({ part: slide.part, source, pt, where: `slide ${slide.number}, shape "${shape.name}"`, paragraphRef: `s${slide.number}/${shape.id}!p${k + 1}` })),
        ...(shape.cells ?? []).flat(2).map((pt) => ({ part: slide.part, source, pt, where: `slide ${slide.number}, table "${shape.name}"` })),
    ]);
}

function notesParagraphs(slide: PptxSlide): SearchParagraph[] {
    const notes = slide.notes;
    if (!notes) return [];
    return notes.shapes.flatMap((shape) => shape.paragraphs.map((pt) => ({ part: notes.part, source: notes.doc.source, pt, where: `the notes of slide ${slide.number}` })));
}

export const replaceText: OpHandler = (ctx, op, i) => {
    const args = replaceArgs(op, i);
    if ('error' in args) return args;
    const scope = typeof op.scope === 'string' ? op.scope : 'all';
    if (!['slides', 'notes', 'all'].includes(scope)) return { error: `Operation ${i} (replace_text) has scope "${scope}"; use slides, notes or all.` };
    const paragraphs: SlideParagraph[] = ctx.model.slides.flatMap((slide) => [
        ...(scope !== 'notes' ? slideParagraphs(slide) : []),
        ...(scope !== 'slides' ? notesParagraphs(slide) : []),
    ]);
    const outcome = replaceAcross(ctx.plan, i, paragraphs, args);
    const changed = outcome.paragraphs.flatMap((p) => ((p as SlideParagraph).paragraphRef ? [(p as SlideParagraph).paragraphRef as string] : []));
    return { summary: replaceSummary(args, outcome), ...(changed.length ? { paragraphs: changed } : {}) };
};

export const setNotes: OpHandler = (ctx, op, i) => {
    const slide = slideOf(ctx, op, i);
    if ('error' in slide) return slide;
    const text = textField(op, 'text', i, { allowEmpty: true });
    if (typeof text !== 'string') return text;
    return planNotes(ctx.model, ctx.plan, slide, text, i);
};

function newLength(ctx: PptxEditContext, shape: PptxShape): number {
    const set = ctx.lengths.get(shape);
    if (set !== undefined) return set;
    let n = 0;
    for (const pt of shape.paragraphs) {
        n += pt.text.length;
        for (const r of ctx.plan.replacements.get(pt.paragraph)?.items ?? []) n += r.text.length - (r.end - r.start);
    }
    return n;
}

/** A warning per shape whose text grew a lot in a box that shrinks text to fit or does not grow. */
export function fitWarnings(ctx: PptxEditContext): void {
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
