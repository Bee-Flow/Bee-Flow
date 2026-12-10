/**
 * A new slide as a copy of an existing one (pptx.edit duplicate_slide, and add_slide, which is a copy
 * with new text):
 *
 *   duplicate_slide { slide, after?, title?, body?: [text], shapes?: [{ shape, paragraphs }] }
 *   add_slide       the same, with title and/or body required; `slide` (or `like`) names the slide whose
 *                   layout and look the new one takes, and defaults to the slide at `after`
 *
 * The copy is a new slide part with the source slide's XML (new text spliced into a string copy, so the
 * source slide is never touched), its own relationships part with the same ids (so every r:id, r:embed
 * and r:link in the XML stays valid), an Override in [Content_Types].xml, a relationship from
 * presentation.xml and a p:sldId in its p:sldIdLst at the asked position. The layout, pictures, media,
 * tags and links are shared with the source slide, as PowerPoint does when it duplicates a slide;
 * speaker notes are not copied. A slide that holds a chart, a diagram, an embedded object, comments or
 * any other part of its own is refused: such a part cannot be shared between two slides. Fields (the
 * slide number, the date) stay fields, so the copy shows its own number. Slide numbers in the other
 * operations of the edit, and in `after`, are those of the presentation before the edit.
 */
import type { Relationship } from '../rels.mts';
import { applySplices, insertAt, type Splice } from '../xmlEdit.mts';
import { R_NS } from '../runText.mts';
import { attributeValue, childElements, descendants, firstChild, type XmlElement } from '../xmlSpans.mts';
import type { OpResult, PptxEditContext } from './editContext.mts';
import { P_NS, PPTX_REL, type PptxShape, type PptxSlide } from './model.mts';
import { paragraphSplices, textBlocker } from './shapeText.mts';
import { findShape } from './textOps.mts';

const SLIDE_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
const P14_NS = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
/** Relationship types (by their last path segment) a copy shares with its source slide. */
const SHARED = new Set(['slideLayout', 'image', 'hyperlink', 'slide', 'media', 'video', 'audio', 'tags']);
const TITLE_TYPES = new Set(['title', 'ctrTitle']);
const BODY_TYPES = ['body', 'obj', 'subTitle'];
const SLD_ID_KEY = '#sldId';

interface TextChange { shape: PptxShape; paragraphs: string[]; label: string }

const typeName = (type: string): string => type.slice(type.lastIndexOf('/') + 1);

function slideAt(ctx: PptxEditContext, raw: unknown, what: string, i: number): PptxSlide | { error: string } {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    const total = ctx.model.slides.length;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) return { error: `Operation ${i}: "${what}" must be a slide number from 1 to ${total}.` };
    return ctx.model.slides[n - 1] ?? { error: `There is no slide ${n}; this presentation has ${total} slide${total === 1 ? '' : 's'}.` };
}

function positionOf(ctx: PptxEditContext, op: Record<string, unknown>, source: PptxSlide, i: number): number | { error: string } {
    if (op.after === undefined || op.after === null) return source.number;
    const n = typeof op.after === 'string' && op.after.trim() !== '' ? Number(op.after) : op.after;
    const total = ctx.model.slides.length;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > total) return { error: `Operation ${i}: "after" must be a slide number from 0 (at the start) to ${total}.` };
    return n;
}

function texts(raw: unknown): string[] | null {
    if (typeof raw === 'string') return raw.split('\n');
    return Array.isArray(raw) && raw.every((t) => typeof t === 'string') ? raw as string[] : null;
}

function placeholderShape(slide: PptxSlide, types: readonly string[]): PptxShape | undefined {
    for (const type of types) {
        const hit = slide.shapes.find((s) => s.placeholder?.type === type && s.txBody);
        if (hit) return hit;
    }
    return undefined;
}

function copyTextShape(slide: PptxSlide, key: 'title' | 'body', types: readonly string[]): PptxShape | undefined {
    const placeholder = placeholderShape(slide, types);
    if (placeholder) return placeholder;
    return key === 'title' && slide.shapes.length === 1 && slide.shapes[0]?.kind === 'text' ? slide.shapes[0] : undefined;
}

/** The text changes the operation asks for on the copy, each on a text shape of the source slide. */
function textChanges(op: Record<string, unknown>, slide: PptxSlide, i: number): TextChange[] | { error: string } {
    const out: TextChange[] = [];
    const add = (shape: PptxShape, raw: unknown, what: string, label: string): string | null => {
        const paragraphs = texts(raw);
        if (!paragraphs) return `Operation ${i}: "${what}" must be a text or a list of texts, one per paragraph.`;
        if (shape.kind !== 'text') return `Operation ${i}: shape "${shape.name}" on slide ${slide.number} holds no text that can be set.`;
        const blocker = textBlocker(shape.paragraphs);
        if (blocker) return `Operation ${i}: shape "${shape.name}" on slide ${slide.number} ${blocker}; its text cannot be set on the copy.`;
        if (out.some((c) => c.shape === shape)) return `Operation ${i} sets the text of shape "${shape.name}" twice.`;
        out.push({ shape, paragraphs, label });
        return null;
    };
    const shapesList = slide.shapes.filter((s) => s.kind === 'text').slice(0, 12).map((s) => `"${s.name}" (id ${s.id})`).join(', ') || 'none';
    for (const [key, types] of [['title', [...TITLE_TYPES]], ['body', BODY_TYPES]] as const) {
        if (op[key] === undefined) continue;
        const shape = copyTextShape(slide, key, types);
        if (!shape) return { error: `Operation ${i}: slide ${slide.number} has no ${key} placeholder to put "${key}" in. Name the shape with shapes:[{shape, paragraphs}]; its text shapes: ${shapesList}.` };
        const problem = add(shape, op[key], key, key === 'title' ? 'the title' : 'the body');
        if (problem) return { error: problem };
    }
    if (op.shapes !== undefined) {
        if (!Array.isArray(op.shapes)) return { error: `Operation ${i}: "shapes" must be a list of {shape, paragraphs}.` };
        for (const entry of op.shapes as unknown[]) {
            const e = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
            const shape = findShape(slide, e.shape);
            if ('error' in shape) return { error: `Operation ${i}: ${shape.error}` };
            const problem = add(shape, e.paragraphs ?? e.text, 'paragraphs', `"${shape.name}"`);
            if (problem) return { error: problem };
        }
    }
    return out;
}

/** The slide's relationships a copy can share, or a sentence naming what it cannot. */
function sharedRelationships(ctx: PptxEditContext, slide: PptxSlide, i: number): Relationship[] | { error: string } {
    const rels = ctx.model.pkg.relationships(slide.part);
    const kept: Relationship[] = [];
    for (const rel of rels) {
        const type = typeName(rel.type);
        if (type === 'notesSlide') continue;
        if (!SHARED.has(type)) {
            const what = type === 'chart' ? 'a chart' : type.startsWith('diagram') ? 'a diagram (SmartArt)' : type.includes('omment') ? 'comments' : type.includes('ole') || type === 'package' ? 'an embedded object' : `a part of type "${type}"`;
            return { error: `Operation ${i}: slide ${slide.number} holds ${what}, which cannot be copied to a new slide here. Copy that slide in PowerPoint, or copy a slide without it and set its text.` };
        }
        kept.push(rel);
    }
    return kept;
}

/** The copy's XML: the new text, and a fresh p14:creationId so the two slides are told apart. */
function copiedXml(slide: PptxSlide, changes: readonly TextChange[]): string {
    const source = slide.doc.source;
    const splices: Splice[] = changes.flatMap((c) => paragraphSplices(source, c.shape.txBody as XmlElement, c.paragraphs, c.shape.paragraphs));
    for (const el of descendants(slide.doc.root, 'creationId', P14_NS)) {
        const attr = el.attributes.find((a) => a.local === 'val' && !a.prefix);
        if (attr) splices.push({ start: attr.valueSpan.start, end: attr.valueSpan.end, text: String(1 + Math.floor(Math.random() * 0xfffffffe)) });
    }
    return applySplices(source, splices);
}

/** A p:sldId id above every id in the list and every id this edit gave out (ids run from 256). */
function nextSlideId(ctx: PptxEditContext, list: XmlElement): number {
    let next = ctx.nextIds.get(SLD_ID_KEY);
    if (next === undefined) {
        next = 256;
        for (const el of childElements(list, 'sldId', P_NS)) {
            const n = Number(attributeValue(el, 'id'));
            if (Number.isSafeInteger(n) && n >= next) next = n + 1;
        }
    }
    ctx.nextIds.set(SLD_ID_KEY, next + 1);
    return next;
}

/** The parts each operation copies from, so a change by another operation of the same edit can be refused. */
export const copiedFrom = new WeakMap<PptxEditContext, Map<string, number>>();

function planCopy(ctx: PptxEditContext, slide: PptxSlide, position: number, changes: readonly TextChange[], i: number): { error: string } | null {
    const rels = sharedRelationships(ctx, slide, i);
    if ('error' in rels) return rels;
    const { pkg } = ctx.model;
    const main = pkg.format.mainPart;
    const doc = pkg.readXml(main);
    const list = firstChild(doc.root, 'sldIdLst', P_NS);
    const ids = list ? childElements(list, 'sldId', P_NS) : [];
    if (!list || ids.length !== ctx.model.slides.length) return { error: `Operation ${i}: the slide list of this presentation could not be read safely, so no slide is added.` };
    const id = nextSlideId(ctx, list);
    if (id >= 2147483648) return { error: `Operation ${i}: this presentation has no free slide id left.` };
    const name = ctx.plan.freePartName(pkg, 'ppt/slides/slide', '.xml');
    const { relationshipId } = ctx.plan.addPart(pkg, name, copiedXml(slide, changes), { contentType: SLIDE_CONTENT_TYPE, relationship: { source: main, type: PPTX_REL.slide } });
    ctx.plan.actions.push((p) => {
        for (const rel of rels) {
            p.addRelationship(name, { id: rel.id, type: rel.type, target: rel.external ? rel.target : rel.partName as string, ...(rel.external ? { targetMode: 'External' as const } : {}) });
        }
    });
    const p = list.prefix ? `${list.prefix}:` : '';
    const r = ids[0]?.attributes.find((a) => a.uri === R_NS)?.prefix ?? 'r';
    const at = position === 0 ? (ids[0] as XmlElement).span.start : (ids[position - 1] as XmlElement).span.end;
    ctx.plan.add(main, [insertAt(at, `<${p}sldId id="${id}" ${r}:id="${relationshipId as string}"/>`)]);
    const from = copiedFrom.get(ctx) ?? new Map<string, number>();
    from.set(slide.part, i);
    copiedFrom.set(ctx, from);
    return null;
}

function copySlide(ctx: PptxEditContext, op: Record<string, unknown>, i: number, needsText: boolean): OpResult {
    const name = String(op.op);
    const rawSource = op.slide ?? op.like ?? (name === 'add_slide' ? op.after : undefined);
    if (rawSource === undefined) return { error: `Operation ${i} (${name}) needs "slide": the number of the slide to copy (its layout and look).` };
    const slide = slideAt(ctx, rawSource, 'slide', i);
    if ('error' in slide) return slide;
    const position = positionOf(ctx, op, slide, i);
    if (typeof position !== 'number') return position;
    const changes = textChanges(op, slide, i);
    if ('error' in changes) return changes;
    if (needsText && !changes.length) return { error: `Operation ${i} (add_slide) needs the new slide's text: "title" and/or "body" (a list of points), or shapes:[{shape, paragraphs}].` };
    const failed = planCopy(ctx, slide, position, changes, i);
    if (failed) return failed;
    const where = position === 0 ? 'at the start' : `after slide ${position}`;
    const text = changes.length ? `, with new text in ${changes.map((c) => c.label).join(', ')}` : '';
    return `Added a copy of slide ${slide.number} ${where}${text} (without speaker notes).`;
}

export const duplicateSlide = (ctx: PptxEditContext, op: Record<string, unknown>, i: number): OpResult => copySlide(ctx, op, i, false);
export const addSlide = (ctx: PptxEditContext, op: Record<string, unknown>, i: number): OpResult => copySlide(ctx, op, i, true);

/** Parts an edit changes besides the copies: a slide another operation changes cannot also be copied in this edit. */
export function copyConflicts(ctx: PptxEditContext, changedParts: ReadonlySet<string>): string[] {
    const from = copiedFrom.get(ctx);
    if (!from) return [];
    const out: string[] = [];
    for (const [part, i] of from) {
        if (!changedParts.has(part)) continue;
        const n = ctx.model.slides.find((s) => s.part === part)?.number;
        out.push(`Operation ${i} copies slide ${n} and another operation of this edit changes that slide. Copy the slide in one edit and change it (or the copy) in the next.`);
    }
    return out;
}
