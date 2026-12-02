/**
 * Whole-slide formatting (pptx.edit):
 *
 *   set_background    the slide's own p:cSld/p:bg/p:bgPr: a:solidFill, or a:blipFill (a:blip r:embed,
 *                     a:srcRect cropping the picture to the slide's proportions, a:stretch) and
 *                     a:effectLst; an optional transparency fades the picture (a:alphaModFix). It
 *                     changes what the slide really shows (./background.mts):
 *                       - a full-slide picture on the slide itself is the background: an image
 *                         replaces that picture; a colour is refused (the picture would cover it);
 *                       - a full-slide picture on the layout or master is drawn above any slide
 *                         background: refused with what it hides, unless hideMasterShapes, which sets
 *                         showMasterSp="0" on the slide and then writes the slide background;
 *                       - otherwise the slide's own p:bg, which wins over the layout's and master's.
 *   set_slide_layout  the slide's slideLayout relationship pointed at another layout; a placeholder
 *                     the new layout lacks is refused; resetPlaceholders drops the slide's own boxes of
 *                     its placeholders so they take the new layout's
 *   set_theme         a:clrScheme slots and the a:latin of a:majorFont / a:minorFont in the theme of
 *                     every master the slides use; the summary says how much of the deck follows it
 */
import { relativeTarget, relsPartFor } from '../rels.mts';
import { A_NS } from '../runText.mts';
import { attributeValue, childElements, firstChild, setAttribute, type XmlElement } from '../xmlSpans.mts';
import { backgroundLabel } from './background.mts';
import { colorWord, cropToFill, writeCrop, writeSolidFill, type Color } from './drawingXml.mts';
import type { ElementPatch } from '../elementPatch.mts';
import { docOf, refList, type OpHandler, type PptxEditContext } from './editContext.mts';
import { matchPlaceholder, resolveBox } from './geometry.mts';
import { slideList } from './layoutText.mts';
import type { ImageData } from './media.mts';
import { P_NS, partsBelow, PPTX_REL, type PptxLayout, type PptxSlide } from './model.mts';
import { OpArgs } from './opArgs.mts';
import { imageArg, replaceBlip } from './pictureOps.mts';
import { slidesOf } from './targets.mts';

interface BackgroundSpec { fill?: Color; image?: ImageData; transparency?: number }

/** A picture as the fill of a background (a:blipFill of p:bgPr), cropped to the slide's proportions. */
function writeBackgroundPicture(ctx: PptxEditContext, bgPr: ElementPatch | null, slide: PptxSlide, spec: BackgroundSpec & { image: ImageData }, i: number): void {
    const { cx, cy } = ctx.model.slideSize;
    const fill = bgPr?.child('a:blipFill', i) ?? null;
    const blip = fill?.child('a:blip', i, { fresh: true });
    blip?.setAttribute('r:embed', ctx.media.relationshipFor(slide.part, spec.image), i);
    if (spec.transparency) blip?.child('a:alphaModFix', i)?.setAttribute('amt', String(Math.round((1 - spec.transparency) * 100000)), i);
    const crop = cropToFill(spec.image.widthPx / spec.image.heightPx, cx / cy);
    writeCrop(fill, crop, i);
    fill?.child('a:stretch', i)?.child('a:fillRect', i);
    ctx.changes.looks.push({ slide: slide.number, box: [0, 0, 1, 1], image: spec.image, crop, ...(spec.transparency ? { transparency: spec.transparency } : {}) });
}

function writeSlideBackground(ctx: PptxEditContext, slide: PptxSlide, spec: BackgroundSpec, i: number): void {
    const cSld = firstChild(slide.doc.root, 'cSld', P_NS) as XmlElement;
    const at = { part: slide.part, source: slide.doc.source };
    const bgPr = ctx.plan.ensure(at, cSld, 'p:bg', i, { label: `the background of slide ${slide.number}` })?.child('p:bgPr', i, { fresh: true }) ?? null;
    const { image } = spec;
    if (image) writeBackgroundPicture(ctx, bgPr, slide, { ...spec, image }, i);
    else if (spec.fill) {
        writeSolidFill(bgPr, spec.fill, i);
        ctx.changes.looks.push({ slide: slide.number, box: [0, 0, 1, 1], fill: spec.fill });
    }
    bgPr?.child('a:effectLst', i);
    ctx.changes.backgrounds.add(slide.number);
    ctx.changes.slides.add(slide.number);
}

/** Hide the layout's and master's shapes on a slide (an attribute of its start tag, written once). */
function hideMasterShapes(ctx: PptxEditContext, slide: PptxSlide): void {
    if (ctx.changes.masterHidden.has(slide.number)) return;
    ctx.changes.masterHidden.add(slide.number);
    ctx.plan.add(slide.part, [setAttribute(slide.doc.source, slide.doc.root, 'showMasterSp', '0')]);
}

function hiddenThings(ctx: PptxEditContext, slide: PptxSlide): string {
    const under = ctx.deck.slides[slide.number - 1]?.under ?? [];
    const words = under.map((u) => (u.text ? `"${u.text}"` : u.kind === 'picture' ? 'a picture' : `a ${u.kind} shape`));
    return [...new Set(words)].slice(0, 6).join(', ') || 'nothing else';
}

/** Per slide: write, replace the slide's full-slide picture, hide the master's shapes, or a refusal reason. */
function backgroundPlan(ctx: PptxEditContext, slide: PptxSlide, spec: BackgroundSpec, hide: boolean): { kind: 'bg' | 'cover' | 'hide' } | { reason: string; group: string } {
    const bg = ctx.deck.slides[slide.number - 1]?.background;
    const cover = bg?.cover;
    if (!cover) return { kind: 'bg' };
    if (cover.from === 'slide') {
        if (spec.image) return { kind: 'cover' };
        return { group: `slide-cover-${slide.number}`, reason: `the background of slide ${slide.number} is the full-slide picture s${slide.number}/${cover.shape}, which would cover a new colour. Pass "image" to replace that picture, or ask the person to delete it in PowerPoint first.` };
    }
    if (hide) return { kind: 'hide' };
    const what = backgroundLabel(bg, slide.number);
    return { group: `under:${what}`, reason: `the background of these slides is the ${what} on the ${cover.from}, drawn above any slide background, so a new one would not show. Pass "hideMasterShapes": true to hide the ${cover.from}'s shapes on these slides (that also hides: ${hiddenThings(ctx, slide)}), or ask the person to change the ${cover.from} in PowerPoint.` };
}

type SlidePlan = { slide: PptxSlide; plan: ReturnType<typeof backgroundPlan> };

/** The refusal of the slides whose background cannot change visibly, grouped by reason; '' when none. */
function refusalOf(plans: readonly SlidePlan[]): string {
    const refused = new Map<string, { reason: string; slides: number[] }>();
    for (const { slide, plan } of plans) {
        if (!('reason' in plan)) continue;
        const entry = refused.get(plan.group) ?? { reason: plan.reason, slides: [] };
        entry.slides.push(slide.number);
        refused.set(plan.group, entry);
    }
    return [...refused.values()].map((r) => `${slideList(r.slides)}: ${r.reason}`).join(' ');
}

/** Replace the slide's own full-slide picture with the new one; its ref. */
function replaceCover(ctx: PptxEditContext, slide: PptxSlide, image: ImageData, i: number): string | null {
    const id = ctx.deck.slides[slide.number - 1]?.background.cover?.shape;
    const shape = slide.shapes.find((s) => s.id === id);
    const { layout, master } = partsBelow(ctx.model, slide);
    const box = shape ? resolveBox(shape, layout, master) : undefined;
    ctx.changes.backgrounds.add(slide.number);
    return shape && box ? replaceBlip(ctx, { slide, shape, box }, image, i) : null;
}

function readBackground(ctx: PptxEditContext, a: OpArgs): { slides: PptxSlide[]; spec: BackgroundSpec; hide: boolean } | undefined {
    const op = a.op;
    const slides = op.slides === undefined && op.slide === undefined ? ctx.model.slides : slidesOf(ctx, op.slides ?? op.slide, a);
    const fill = a.color('fill');
    const image = a.has('image') ? imageArg(a) : undefined;
    const transparency = a.number('transparency', { min: 0, max: 0.8 });
    const hide = a.boolean('hideMasterShapes') === true;
    if (!a.error && (fill === undefined) === (image === undefined)) a.fail('give either "fill" (a colour) or "image".');
    if (a.error || !slides) return undefined;
    return { slides, hide, spec: { ...(fill && fill !== 'none' ? { fill } : {}), ...(image ? { image } : {}), ...(transparency ? { transparency } : {}) } };
}

export const setBackground: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const read = readBackground(ctx, a);
    if (!read) return { error: a.error as string };
    const { slides, spec, hide } = read;
    const plans: SlidePlan[] = slides.map((slide) => ({ slide, plan: backgroundPlan(ctx, slide, spec, hide) }));
    const refusal = refusalOf(plans);
    if (refusal) return a.refuse(refusal);
    const replaced: string[] = [];
    const written: number[] = [];
    for (const { slide, plan } of plans) {
        if ('reason' in plan) continue;
        if (plan.kind === 'cover' && spec.image) {
            const ref = replaceCover(ctx, slide, spec.image, i);
            if (ref) replaced.push(ref);
            continue;
        }
        if (plan.kind === 'hide') hideMasterShapes(ctx, slide);
        writeSlideBackground(ctx, slide, spec, i);
        written.push(slide.number);
    }
    return { summary: backgroundSummary(spec, written, replaced, hide), refs: [...written.map((n) => `s${n}/bg`), ...replaced] };
};

function backgroundSummary(spec: BackgroundSpec, written: readonly number[], replaced: readonly string[], hide: boolean): string {
    const what = spec.image ? `the picture ${spec.image.name ?? ''}`.trim() : `the colour ${spec.fill ? colorWord(spec.fill) : ''}`;
    const hidden = hide ? ' (the layout\'s and master\'s shapes are hidden there)' : '';
    const parts = [
        written.length ? `Set ${what} as the background of ${slideList(written)}${hidden}` : '',
        replaced.length ? `replaced ${replaced.length === 1 ? 'the full-slide picture' : `${replaced.length} full-slide pictures`} with it` : '',
    ].filter(Boolean);
    return `${parts.join('; ')}.`;
}

function layoutNamed(ctx: PptxEditContext, name: string): { part: string; layout: PptxLayout } | undefined {
    const wanted = name.trim().toLowerCase();
    for (const [part, layout] of ctx.model.layouts) if ((layout.name ?? '').toLowerCase() === wanted) return { part, layout };
    return undefined;
}

function allLayoutNames(ctx: PptxEditContext): string {
    const pkg = ctx.model.pkg;
    const names = new Set<string>();
    for (const part of pkg.partNames()) {
        if (!part.startsWith('ppt/slideLayouts/') || !part.endsWith('.xml')) continue;
        const cSld = firstChild(pkg.readXml(part).root, 'cSld', P_NS);
        const name = cSld ? attributeValue(cSld, 'name') : undefined;
        if (name) names.add(`"${name}"`);
    }
    return [...names].join(', ') || 'none';
}

/** Every layout part of the package by name, read when the slides use only some of them. */
function anyLayout(ctx: PptxEditContext, name: string): { part: string; layout: PptxLayout } | undefined {
    const known = layoutNamed(ctx, name);
    if (known) return known;
    const pkg = ctx.model.pkg;
    for (const part of pkg.partNames()) {
        if (!part.startsWith('ppt/slideLayouts/') || !part.endsWith('.xml') || ctx.model.layouts.has(part)) continue;
        const doc = pkg.readXml(part);
        const cSld = firstChild(doc.root, 'cSld', P_NS);
        if ((cSld ? attributeValue(cSld, 'name') ?? '' : '').toLowerCase() !== name.trim().toLowerCase()) continue;
        const tree = cSld ? firstChild(cSld, 'spTree', P_NS) : undefined;
        const shapes = tree ? childElements(tree).filter((c) => c.local === 'sp').map((el) => {
            const nv = firstChild(el, 'nvSpPr', P_NS);
            const nvPr = nv ? firstChild(nv, 'nvPr', P_NS) : undefined;
            const ph = nvPr ? firstChild(nvPr, 'ph', P_NS) : undefined;
            return ph ? { placeholder: { type: attributeValue(ph, 'type') ?? 'obj', ...(attributeValue(ph, 'idx') ? { idx: attributeValue(ph, 'idx') } : {}) } } : {};
        }) : [];
        return { part, layout: { shapes } as unknown as PptxLayout };
    }
    return undefined;
}

function retarget(pkg: PptxEditContext['model']['pkg'], source: string, id: string, target: string): void {
    const relsPart = pkg.resolvePart(relsPartFor(source));
    if (!relsPart) return;
    const doc = pkg.readXml(relsPart);
    const el = childElements(doc.root, 'Relationship').find((r) => attributeValue(r, 'Id') === id);
    if (el) pkg.spliceText(relsPart, [setAttribute(doc.source, el, 'Target', relativeTarget(source, target))]);
}

/** The placeholders of the slides that the layout has no place for, as "s9/3 \"Text 2\" (body)". */
function missingPlaceholders(slides: readonly PptxSlide[], layout: PptxLayout): string[] {
    const missing: string[] = [];
    for (const slide of slides) {
        for (const shape of slide.shapes) {
            if (shape.placeholder && !matchPlaceholder(layout.shapes, shape.placeholder)) missing.push(`s${slide.number}/${shape.id} "${shape.name}" (${shape.placeholder.type})`);
        }
    }
    return missing;
}

/** Point one slide at another layout; with reset, its placeholders drop their own boxes. */
function relayout(ctx: PptxEditContext, slide: PptxSlide, layoutPart: string, reset: boolean, i: number): void {
    const rel = ctx.model.pkg.relationships(slide.part).find((r) => r.type === PPTX_REL.slideLayout);
    if (!rel) return;
    ctx.plan.actions.push((pkg) => retarget(pkg, slide.part, rel.id, layoutPart));
    ctx.changes.slides.add(slide.number);
    for (const shape of reset ? slide.shapes.filter((s) => s.placeholder && s.xfrm) : []) {
        const spPr = firstChild(shape.el, 'spPr', P_NS);
        if (spPr) ctx.plan.patch({ part: slide.part, source: slide.doc.source }, spPr, { label: `shape "${shape.name}" on slide ${slide.number}` }).removeChild('a:xfrm', i);
    }
}

export const setSlideLayout: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const slides = slidesOf(ctx, op.slides ?? op.slide, a);
    const name = a.text('layout', { required: true });
    const reset = a.boolean('resetPlaceholders') === true;
    if (a.error || !slides || !name) return { error: a.error as string };
    const found = anyLayout(ctx, name);
    if (!found) return a.refuse(`this presentation has no layout "${name}". Its layouts: ${allLayoutNames(ctx)}.`);
    const missing = missingPlaceholders(slides, found.layout);
    if (missing.length) return a.refuse(`layout "${name}" has no place for ${refList(missing, 4)}; choose a layout that has these placeholders, or move their text first.`);
    for (const slide of slides) relayout(ctx, slide, found.part, reset, i);
    const nonPlaceholders = slides.reduce((n, s) => n + s.shapes.filter((x) => !x.placeholder).length, 0);
    const kept = nonPlaceholders ? ` ${nonPlaceholders} shapes that are not placeholders keep their place.` : '';
    return `Gave ${slideList(slides.map((s) => s.number))} the layout "${name}"${reset ? '; their placeholders take its boxes' : ''}.${kept}`;
};

const SLOTS = ['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
const HEX_DIGITS = '0123456789ABCDEF';

function themeParts(ctx: PptxEditContext): string[] {
    return [...new Set([...ctx.model.masters.values()].map((m) => m.themePart).filter((p): p is string => Boolean(p)))];
}

function themeColors(a: OpArgs): Array<[string, string]> {
    const c = a.op.colors;
    if (c !== undefined && (typeof c !== 'object' || c === null || Array.isArray(c))) {
        a.fail('"colors" must be {accent1: "#RRGGBB", ...}.');
        return [];
    }
    const colors: Array<[string, string]> = [];
    for (const [slot, value] of Object.entries((c ?? {}) as Record<string, unknown>)) {
        const hex = typeof value === 'string' ? value.replace('#', '').toUpperCase() : '';
        if (!SLOTS.includes(slot)) a.fail(`"colors.${slot}" is not a theme colour; the slots are ${SLOTS.join(', ')}.`);
        else if (hex.length !== 6 || ![...hex].every((ch) => HEX_DIGITS.includes(ch))) a.fail(`"colors.${slot}" must be "#RRGGBB".`);
        else colors.push([slot, hex]);
    }
    return colors;
}

function themeFonts(a: OpArgs): Array<['majorFont' | 'minorFont', string]> {
    const f = a.op.fonts;
    const raw = f && typeof f === 'object' ? f as Record<string, unknown> : {};
    const out: Array<['majorFont' | 'minorFont', string]> = [];
    if (typeof raw.major === 'string' && raw.major.trim()) out.push(['majorFont', raw.major.trim()]);
    if (typeof raw.minor === 'string' && raw.minor.trim()) out.push(['minorFont', raw.minor.trim()]);
    return out;
}

/** The theme part's colour slots and fonts set. */
function writeTheme(ctx: PptxEditContext, part: string, colors: Array<[string, string]>, fonts: Array<['majorFont' | 'minorFont', string]>, i: number): void {
    const doc = docOf(ctx, part);
    const at = { part, source: doc.source };
    const elements = firstChild(doc.root, 'themeElements', A_NS);
    const scheme = elements ? firstChild(elements, 'clrScheme', A_NS) : undefined;
    for (const [slot, hex] of colors) {
        const el = scheme ? firstChild(scheme, slot, A_NS) : undefined;
        if (el) ctx.plan.patch(at, el, { label: `theme colour ${slot}` }).child('a:srgbClr', i, { fresh: true })?.setAttribute('val', hex, i);
    }
    const fontScheme = elements ? firstChild(elements, 'fontScheme', A_NS) : undefined;
    for (const [which, face] of fonts) {
        const font = fontScheme ? firstChild(fontScheme, which, A_NS) : undefined;
        const latin = font ? firstChild(font, 'latin', A_NS) : undefined;
        if (latin) ctx.plan.patch(at, latin, { label: `the ${which === 'majorFont' ? 'heading' : 'body'} font of the theme` }).setAttribute('typeface', face, i);
    }
}

export const setTheme: OpHandler = (ctx, op, i) => {
    const a = new OpArgs(op, i);
    const colors = themeColors(a);
    const fonts = themeFonts(a);
    const parts = themeParts(ctx);
    if (!a.error && !colors.length && !fonts.length) a.fail('give "colors" and/or "fonts".');
    if (!a.error && !parts.length) a.fail('this presentation has no theme to change.');
    if (a.error) return { error: a.error };
    for (const part of parts) writeTheme(ctx, part, colors, fonts, i);
    for (const slide of ctx.model.slides) ctx.changes.slides.add(slide.number);
    const share = Math.round(ctx.deck.coverage.all * 100);
    const what = [...colors.map(([slot, hex]) => `${slot} #${hex}`), ...fonts.map(([w, face]) => `${w === 'majorFont' ? 'headings' : 'body text'} ${face}`)].join(', ');
    const rest = share < 50 ? '; the rest has fixed colours and fonts, so use format_text and set_fill_line for those' : '';
    return `Changed the theme: ${what}. About ${share}% of the deck's text and fills follow the theme${rest}.`;
};
