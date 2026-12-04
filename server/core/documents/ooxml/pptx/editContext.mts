/**
 * What every PowerPoint operation of one edit shares: the presentation as read
 * before the edit (model and deck), the plan the operations write into, the
 * pictures being added, the next free shape id per slide, and a log of what
 * changed for the review after the edit (./editReview.mts).
 */
import type { EditPlan } from '../docx/editPlan.mts';
import type { OfficeFormatLimits } from '../limits.mts';
import { A_NS } from '../runText.mts';
import { attributeValue, descendants, type XmlDocument } from '../xmlSpans.mts';
import type { Deck } from './deck.mts';
import type { Color } from './drawingXml.mts';
import type { ImageData, MediaPlanner } from './media.mts';
import { P_NS, type PptxModel, type PptxShape, type PptxSlide } from './model.mts';
import type { Crop } from './shapeProps.mts';

/** What lies behind text after a change: a new picture (with its crop) over a part of the slide, or a colour. */
export interface LookChange {
    slide: number;
    /** [x, y, w, h] fractions of the slide the new look covers. */
    box: [number, number, number, number];
    image?: ImageData;
    crop?: Crop;
    /** 0..1: how far the picture fades to white. */
    transparency?: number;
    fill?: Color;
    /** Paint order of the new picture on the slide; only text above it is checked. Absent: the background. */
    z?: number;
    /** The picture shape this look is ("s2/9"), when it is one (not a background). */
    ref?: string;
}

export interface EditChanges {
    /** Shapes changed or added ("s2/7"). */
    refs: Set<string>;
    /** Slides with any change. */
    slides: Set<number>;
    /** Slides whose background changed. */
    backgrounds: Set<number>;
    /** Slides that hide their layout's and master's shapes after this edit. */
    masterHidden: Set<number>;
    looks: LookChange[];
}

export interface PptxEditContext {
    model: PptxModel;
    deck: Deck;
    plan: EditPlan;
    /** New text length of shapes whose whole text was set. */
    lengths: Map<PptxShape, number>;
    media: MediaPlanner;
    changes: EditChanges;
    /** Next free cNvPr id per slide part. */
    nextIds: Map<string, number>;
    limits: OfficeFormatLimits;
    /** Parts other than slides (a theme), parsed once per edit so every patch of a part shares one tree. */
    docs: Map<string, XmlDocument>;
}

/** What an operation answers: a summary (with the refs it touched) or a refusal. */
export type OpResult = string | { summary: string; refs?: string[]; paragraphs?: string[] } | { error: string };
export type OpHandler = (ctx: PptxEditContext, op: Record<string, unknown>, i: number) => OpResult;

export function newChanges(): EditChanges {
    return { refs: new Set(), slides: new Set(), backgrounds: new Set(), masterHidden: new Set(), looks: [] };
}

/** A part's tree, parsed once per edit. */
export function docOf(ctx: PptxEditContext, part: string): XmlDocument {
    const known = ctx.docs.get(part);
    if (known) return known;
    const doc = ctx.model.pkg.readXml(part);
    ctx.docs.set(part, doc);
    return doc;
}

/** Note a changed shape. */
export function touched(ctx: PptxEditContext, slide: PptxSlide, id: string): string {
    const ref = `s${slide.number}/${id}`;
    ctx.changes.refs.add(ref);
    ctx.changes.slides.add(slide.number);
    return ref;
}

/**
 * Note a moved or resized group: its ref for the summary, and every shape inside it (nested groups
 * too) as changed, since those are what the layout lines and the preview's outline name.
 */
export function touchedGroup(ctx: PptxEditContext, slide: PptxSlide, id: string): string {
    for (const shape of slide.shapes) {
        for (let g = shape.group; g; g = g.parent) {
            if (g.id === id) { ctx.changes.refs.add(`s${slide.number}/${shape.id}`); break; }
        }
    }
    ctx.changes.slides.add(slide.number);
    return `s${slide.number}/${id}`;
}

/** A fresh shape id on a slide: above every cNvPr id in the part, and above those this edit already gave out. */
export function nextShapeId(ctx: PptxEditContext, slide: PptxSlide): number {
    let next = ctx.nextIds.get(slide.part);
    if (next === undefined) {
        let highest = 1;
        for (const el of descendants(slide.doc.root, 'cNvPr', P_NS)) {
            const n = Number(attributeValue(el, 'id'));
            if (Number.isSafeInteger(n) && n > highest) highest = n;
        }
        next = highest + 1;
    }
    ctx.nextIds.set(slide.part, next + 1);
    return next;
}

/** The text runs of a shape's paragraphs, for summaries. */
export function hasText(shape: PptxShape): boolean {
    return shape.paragraphs.some((p) => p.text.trim()) || Boolean(shape.txBody && [...descendants(shape.txBody, 'r', A_NS)].length);
}

/** "7 shapes", "1 slide". */
export function count(list: readonly unknown[], noun = 'shape'): string {
    return `${list.length} ${noun}${list.length === 1 ? '' : 's'}`;
}

/** "s2/3, s3/3, s4/3 and 5 more". */
export function refList(refs: readonly string[], max = 6): string {
    if (refs.length <= max) return refs.join(', ');
    return `${refs.slice(0, max).join(', ')} and ${refs.length - max} more`;
}
