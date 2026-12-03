/**
 * Pictures in slides (pptx.edit). The image comes as plain data from the tool
 * layer (./media.mts); one media part is stored per distinct picture and each
 * slide that shows it gets its own relationship.
 *
 *   replace_picture  p:blipFill/a:blip pointed at the new picture (a:blip written fresh, so an older
 *                    SVG or effect of the old picture does not stay over it); a:srcRect recomputed so
 *                    the new picture fills the frame without being stretched (fit-frame instead
 *                    resizes the frame to the picture inside the old one). The frame stays, so a
 *                    picture in a group or a picture placeholder can be replaced too.
 *   add_picture      a new p:pic with the next free id, in front or behind; "contain" fits the
 *                    picture inside the box, "cover" fills the box and crops
 */
import { A_NS } from '../runText.mts';
import { firstChild } from '../xmlSpans.mts';
import { cropToFill, writeCrop, boxToEmu, isOffSlide, pictureXml, prefixesAt, type EmuBox } from './drawingXml.mts';
import { count, nextShapeId, touched, type OpHandler, type PptxEditContext } from './editContext.mts';
import { resolveBox, type ResolvedBox } from './geometry.mts';
import { imageOf, type ImageData } from './media.mts';
import { P_NS, partsBelow, type PptxShape, type PptxSlide } from './model.mts';
import type { Crop } from './shapeProps.mts';
import { OpArgs } from './opArgs.mts';
import { insertShape } from './shapeOps.mts';
import { opSlides, targetsOf, type Target } from './targets.mts';

/** The image of an operation, refusing through `a` when there is none. */
export function imageArg(a: OpArgs): ImageData | undefined {
    const image = imageOf(a.op.image);
    return 'error' in image ? a.fail(image.error) : image;
}

const aspectOf = (image: ImageData): number => image.widthPx / image.heightPx;

function fracOf(ctx: PptxEditContext, box: { x: number; y: number; w: number; h: number }): [number, number, number, number] {
    const { cx, cy } = ctx.model.slideSize;
    return [box.x / cx, box.y / cy, box.w / cx, box.h / cy];
}

/** A picture shape on a slide, with where it sits. */
export interface PlacedPicture { slide: PptxSlide; shape: PptxShape; box: ResolvedBox }

/**
 * Point a picture shape at `image`, cropped to fill its frame. Returns its ref. Shared with
 * set_background, which replaces a full-slide picture this way.
 */
export function replaceBlip(ctx: PptxEditContext, at: PlacedPicture, image: ImageData, i: number): string {
    const { slide, shape, box } = at;
    const part = { part: slide.part, source: slide.doc.source };
    const blipFill = firstChild(shape.el, 'blipFill', P_NS);
    const label = `the picture of "${shape.name}" on slide ${slide.number}`;
    const rId = ctx.media.relationshipFor(slide.part, image);
    const fill = blipFill ? ctx.plan.patch(part, blipFill, { label }) : ctx.plan.ensure(part, shape.el, 'p:blipFill', i, { label });
    fill?.child('a:blip', i, { fresh: true })?.setAttribute('r:embed', rId, i);
    const crop = cropToFill(aspectOf(image), box.w / Math.max(1, box.h));
    writeCrop(fill, crop, i);
    fill?.child('a:stretch', i)?.child('a:fillRect', i);
    const ref = touched(ctx, slide, shape.id);
    ctx.changes.looks.push({ slide: slide.number, box: fracOf(ctx, box.bbox), image, crop, z: shape.z, ref });
    return ref;
}

/** A frame of the picture's proportions, centred inside `box`. */
function containedIn(box: EmuBox, aspect: number): EmuBox {
    if (box.w / box.h > aspect) {
        const w = box.h * aspect;
        return { x: box.x + (box.w - w) / 2, y: box.y, w, h: box.h };
    }
    const h = box.w / aspect;
    return { x: box.x, y: box.y + (box.h - h) / 2, w: box.w, h };
}

/** fit-frame: the picture's frame resized to the new picture's proportions, inside the old frame. A sentence when it cannot be. */
function fitFrame(ctx: PptxEditContext, at: PlacedPicture, ref: string, image: ImageData, i: number): string | ResolvedBox {
    const { slide, shape, box } = at;
    if (shape.group || box.from !== 'own') return `${ref} ${shape.group ? 'sits in a group' : 'takes its box from the layout'}, so its frame cannot be resized; use fit "fill-frame".`;
    const spPr = firstChild(shape.el, 'spPr', P_NS);
    const xfrmEl = spPr ? firstChild(spPr, 'xfrm', A_NS) : undefined;
    if (!xfrmEl) return `${ref} has no box of its own; use fit "fill-frame".`;
    const next = containedIn(box, aspectOf(image));
    const xfrm = ctx.plan.patch({ part: slide.part, source: slide.doc.source }, xfrmEl, { label: `shape "${shape.name}" on slide ${slide.number}` });
    const r = (v: number): string => String(Math.round(v));
    xfrm.child('a:off', i)?.setAttribute('x', r(next.x), i);
    xfrm.child('a:off', i)?.setAttribute('y', r(next.y), i);
    xfrm.child('a:ext', i)?.setAttribute('cx', r(next.w), i);
    xfrm.child('a:ext', i)?.setAttribute('cy', r(next.h), i);
    return { ...box, ...next, bbox: next };
}

/** The picture a target names, with its box; a sentence when it is no picture or has no place. */
function pictureTarget(ctx: PptxEditContext, t: Target): PlacedPicture | string {
    if (t.kind !== 'shape' || t.shape.kind !== 'picture') {
        return `${t.ref} is ${t.kind === 'shape' ? `a ${t.deck?.role ?? t.shape.kind}` : 'a group'}, not a picture. Pictures carry role picture, background or decoration in office_inspect view "layout".`;
    }
    const { layout, master } = partsBelow(ctx.model, t.slide);
    const box = resolveBox(t.shape, layout, master);
    return box ? { slide: t.slide, shape: t.shape, box } : `${t.ref} has no position on the slide.`;
}

export const replacePicture: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const targets = targetsOf(ctx, a);
    const image = imageArg(a);
    const fit = a.oneOf('fit', ['fill-frame', 'fit-frame'] as const) ?? 'fill-frame';
    if (a.error || !targets || !image) return { error: a.error as string };
    const refs: string[] = [];
    for (const t of targets) {
        const at = pictureTarget(ctx, t);
        if (typeof at === 'string') return a.refuse(at);
        const box = fit === 'fit-frame' ? fitFrame(ctx, at, t.ref, image, i) : at.box;
        if (typeof box === 'string') return a.refuse(box);
        refs.push(replaceBlip(ctx, { ...at, box }, image, i));
    }
    const how = fit === 'fill-frame' ? 'cropped to fill its frame' : 'its frame fitted to the picture';
    return { summary: `Replaced ${count(refs, 'picture')} with ${image.name ?? 'the new image'} (${image.widthPx}×${image.heightPx}), ${how}.`, refs };
};

interface NewPicture { image: ImageData; box: EmuBox; crop: Crop; z: 'front' | 'back'; name: string | undefined; fit: 'contain' | 'cover' }

function readNewPicture(ctx: PptxEditContext, a: OpArgs): NewPicture | undefined {
    const image = imageArg(a);
    const given = a.box('box', { full: true });
    const unit = a.unit();
    const fit = a.oneOf('fit', ['contain', 'cover'] as const) ?? 'contain';
    const z = a.oneOf('z', ['front', 'back'] as const) ?? 'front';
    const name = a.text('name');
    if (a.error || !image || !given) return undefined;
    const frame = boxToEmu(given, unit, ctx.model.slideSize) as EmuBox;
    if (a.op.allowOutside !== true && isOffSlide(frame, ctx.model.slideSize)) return a.fail('the box reaches beyond the slide; pass "allowOutside": true if that is meant.');
    const box = fit === 'contain' ? containedIn(frame, aspectOf(image)) : frame;
    const crop = fit === 'cover' ? cropToFill(aspectOf(image), frame.w / frame.h) : { l: 0, t: 0, r: 0, b: 0 };
    return { image, box, crop, z, name, fit };
}

export const addPicture: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const slides = opSlides(ctx, a);
    const pic = slides ? readNewPicture(ctx, a) : undefined;
    if (a.error || !slides || !pic) return { error: a.error as string };
    const { image, box, crop, z } = pic;
    const refs: string[] = [];
    for (const slide of slides) {
        const id = nextShapeId(ctx, slide);
        const rId = ctx.media.relationshipFor(slide.part, image);
        const label = `Bee Flow: ${pic.name ?? 'picture'} ${id}`;
        if (!insertShape(ctx, slide, (tree) => pictureXml(prefixesAt(tree), { id, name: label, ...(image.name ? { descr: image.name } : {}), rId, box, crop }), z)) continue;
        const ref = touched(ctx, slide, String(id));
        ctx.changes.looks.push({ slide: slide.number, box: fracOf(ctx, box), image, crop, z: z === 'back' ? -1 : Number.MAX_SAFE_INTEGER, ref });
        refs.push(ref);
    }
    return { summary: `Added ${image.name ?? 'the image'} to ${count(refs, 'slide')}, ${pic.fit === 'cover' ? 'filling' : 'fitted inside'} the box.`, refs };
};
