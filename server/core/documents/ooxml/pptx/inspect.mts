/**
 * The 'pptx.inspect' worker job: what a presentation holds, so an edit can name
 * what it changes. Nothing is changed. Slides come in the order the
 * presentation shows them.
 *
 *   args { view?: 'overview' | 'slides' | 'layout', slides?: '1-5' | '3' | '2,4-6', cursor?: string,
 *          refs?: ['s2/7'], fields?: ['text', 'box', 'format', 'notes'] }
 *   overview  per slide: number, hidden, layout name, title (the title
 *             placeholder, else the shape whose role guess is title), whether
 *             it has notes, and how many shapes, pictures, charts and tables
 *   slides    per slide: every shape (id, name, kind, placeholder, autofit,
 *             text per paragraph, table cells) and the notes text
 *   layout    compact text lines about geometry and formatting: an overview
 *             without slides/refs, shape lines with them (./layoutView.mts)
 *
 * Pages are capped by OFFICE_INSPECT_MAX_ROWS and OFFICE_INSPECT_MAX_CHARS.
 */
import { clip, cursorIndex, inspectCaps, takePage } from '../docx/paging.mts';
import type { OoxmlPackage } from '../package.mts';
import { deckOf } from './deck.mts';
import { layoutView, slideTitle } from './layoutView.mts';
import { openPptx, shapeText, type PptxModel, type PptxShape, type PptxSlide } from './model.mts';

const TEXT_CAP = 2000;

export interface PptxShapeView {
    id: string;
    name: string;
    kind: PptxShape['kind'];
    placeholder?: { type: string; idx?: string };
    /** shrink: text shrinks to fit; grow: the box grows; none: neither; absent: as the layout says. */
    autofit?: PptxShape['autofit'];
    paragraphs?: string[];
    table?: { rows: number; columns: number; cells: string[][] };
}

function notesText(slide: PptxSlide): string | null {
    const body = slide.notes?.body;
    return body ? clip(shapeText(body), TEXT_CAP) : null;
}

function shapeView(shape: PptxShape): PptxShapeView {
    const view: PptxShapeView = { id: shape.id, name: shape.name, kind: shape.kind };
    if (shape.placeholder) view.placeholder = shape.placeholder;
    if (shape.autofit) view.autofit = shape.autofit;
    if (shape.kind === 'text') view.paragraphs = shape.paragraphs.map((p) => clip(p.text, TEXT_CAP));
    if (shape.cells) {
        const cells = shape.cells.map((row) => row.map((cell) => clip(cell.map((p) => p.text).join('\n'), TEXT_CAP)));
        view.table = { rows: cells.length, columns: Math.max(0, ...cells.map((r) => r.length)), cells };
    }
    return view;
}

function count(slide: PptxSlide, kinds: Array<PptxShape['kind']>): number {
    return slide.shapes.filter((s) => kinds.includes(s.kind)).length;
}

function summary(slide: PptxSlide, title: string): Record<string, unknown> {
    return {
        number: slide.number, hidden: slide.hidden, layout: slide.layoutName ?? null, title: clip(title, 200),
        hasNotes: Boolean(notesText(slide)), shapes: slide.shapes.length,
        pictures: count(slide, ['picture', 'media']), charts: count(slide, ['chart']), tables: count(slide, ['table']),
    };
}

function detail(slide: PptxSlide): Record<string, unknown> {
    return { number: slide.number, hidden: slide.hidden, layout: slide.layoutName ?? null, shapes: slide.shapes.map(shapeView), notes: notesText(slide) };
}

/** Slide numbers named by "1-5", "3" or "2,4-6" (all slides for anything else). */
export function selectSlides(model: PptxModel, spec: unknown): PptxSlide[] {
    if (typeof spec !== 'string' || !spec.trim()) return model.slides;
    const wanted = new Set<number>();
    for (const part of spec.split(',')) {
        const [from, to] = part.split('-').map((x) => Number(x.trim()));
        const last = to === undefined ? from : to;
        if (!Number.isInteger(from) || !Number.isInteger(last)) continue;
        for (let n = from as number; n <= (last as number) && n <= model.slides.length; n += 1) wanted.add(n);
    }
    return model.slides.filter((s) => wanted.has(s.number));
}

export interface PptxInspectArgs {
    view?: 'overview' | 'slides' | 'layout';
    slides?: string;
    cursor?: string;
    refs?: unknown;
    fields?: unknown;
}

export function inspectPptx(pkg: OoxmlPackage, args: PptxInspectArgs = {}): Record<string, unknown> {
    const model = openPptx(pkg);
    if (args.view === 'layout') return { ...layoutView(deckOf(model), args) };
    const caps = inspectCaps();
    const head = { format: pkg.format.format, packageHash: pkg.sourceHash, slideCount: model.slides.length, hasNotesMaster: Boolean(model.notesMasterPart) };
    if (args.view === 'slides') {
        const page = takePage(selectSlides(model, args.slides).map(detail), cursorIndex(args.cursor), caps);
        return { view: 'slides', ...head, slides: page.items, nextCursor: page.nextCursor };
    }
    const deck = deckOf(model);
    const page = takePage(model.slides.map((slide, i) => summary(slide, slideTitle(deck.slides[i] as Parameters<typeof slideTitle>[0]))), cursorIndex(args.cursor), caps);
    return { view: 'overview', ...head, slides: page.items, nextCursor: page.nextCursor };
}

export function run(pkg: OoxmlPackage, args: unknown): { result: Record<string, unknown> } {
    return { result: inspectPptx(pkg, (args && typeof args === 'object' ? args : {}) as PptxInspectArgs) };
}
