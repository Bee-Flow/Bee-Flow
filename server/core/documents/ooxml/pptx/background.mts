/**
 * Where the background a slide shows comes from, so "replace the background"
 * changes the right place. Two layers count:
 *   fill   the p:bg of the slide, else of its layout, else of its master
 *          (picture, solid, gradient, pattern, a theme style, or none)
 *   cover  a picture covering at least OFFICE_COVER_SHARE of the slide: on the
 *          slide itself, else on the layout, else on the master; layout and
 *          master pictures count only while showMasterSp lets them show
 * A cover hides the fill, so a new p:bg under a full-bleed picture changes
 * nothing visible. `sharedBy` is how many slides show this same background.
 */
import { firstChild } from '../xmlSpans.mts';
import { resolveBox, slideCoverage } from './geometry.mts';
import { partsBelow, type PptxLayout, type PptxMaster, type PptxModel, type PptxSheet, type PptxSlide } from './model.mts';
import { P_NS, readFill, type FillKind } from './shapeProps.mts';
import { resolveColor, type PptxTheme } from './theme.mts';

/** A picture covering this share of the slide counts as its background. */
export const COVER_SHARE = 0.95;

export type BackgroundFrom = 'slide' | 'layout' | 'master';

export interface BackgroundInfo {
    fill: { from: BackgroundFrom | 'none'; part?: string; kind: FillKind | 'theme'; media?: string; color?: string };
    cover?: { from: BackgroundFrom; part: string; shape: string; media?: string };
    /** False when the slide hides its layout's and master's shapes. */
    showMasterSp: boolean;
    /** Slides that show this same background (the same cover picture, else the same p:bg). */
    sharedBy: number;
}

function mediaOf(pkg: PptxModel['pkg'], part: string, rId: string | undefined): string | undefined {
    const rel = rId ? pkg.relationships(part).find((r) => r.id === rId && !r.external && r.partName) : undefined;
    return rel?.partName && pkg.hasPart(rel.partName) ? pkg.resolvePart(rel.partName) : undefined;
}

function fillOf(model: PptxModel, sheet: PptxSheet, from: BackgroundFrom, theme: PptxTheme, clrMap: Record<string, string>): BackgroundInfo['fill'] | undefined {
    const bg = sheet.bg;
    if (!bg) return undefined;
    const bgPr = firstChild(bg, 'bgPr', P_NS);
    if (!bgPr) return { from, part: sheet.part, kind: firstChild(bg, 'bgRef', P_NS) ? 'theme' : 'none' };
    const fill = readFill(bgPr);
    const out: BackgroundInfo['fill'] = { from, part: sheet.part, kind: fill?.kind ?? 'none' };
    const media = mediaOf(model.pkg, sheet.part, fill?.embed);
    if (media) out.media = media;
    const color = resolveColor(fill?.color, theme, clrMap);
    if (color) out.color = color;
    return out;
}

function coverOn(sheet: PptxSheet, from: BackgroundFrom, model: PptxModel, layout: PptxLayout | undefined, master: PptxMaster | undefined): BackgroundInfo['cover'] | undefined {
    for (let i = sheet.shapes.length - 1; i >= 0; i -= 1) {
        const shape = sheet.shapes[i] as PptxSheet['shapes'][number];
        const isPicture = shape.kind === 'picture' || (shape.kind === 'text' && shape.fill?.kind === 'picture' && !shape.paragraphs.some((p) => p.text.trim()));
        if (!isPicture) continue;
        const box = resolveBox(shape, from === 'slide' ? layout : undefined, from === 'master' ? undefined : master);
        if (box && slideCoverage(box.bbox, model.slideSize) >= COVER_SHARE) {
            const media = shape.picture?.media ?? mediaOf(model.pkg, sheet.part, shape.fill?.embed);
            return { from, part: sheet.part, shape: shape.id, ...(media ? { media } : {}) };
        }
    }
    return undefined;
}

/** The topmost full-bleed picture the slide shows: its own, else its layout's, else its master's while they show. */
function coverBelow(model: PptxModel, slide: PptxSlide, layout: PptxLayout | undefined, master: PptxMaster | undefined): BackgroundInfo['cover'] | undefined {
    const own = coverOn(slide, 'slide', model, layout, master);
    if (own || !slide.showMasterSp) return own;
    const onLayout = layout ? coverOn(layout, 'layout', model, undefined, master) : undefined;
    if (onLayout || (layout && !layout.showMasterSp)) return onLayout;
    return master ? coverOn(master, 'master', model, undefined, undefined) : undefined;
}

/** The background of one slide, without sharedBy (see slideBackgrounds). */
export function slideBackground(model: PptxModel, slide: PptxSlide, theme: PptxTheme): Omit<BackgroundInfo, 'sharedBy'> {
    const { layout, master } = partsBelow(model, slide);
    const clrMap = master?.clrMap ?? {};
    const sheets: Array<[PptxSheet | undefined, BackgroundFrom]> = [[slide, 'slide'], [layout, 'layout'], [master, 'master']];
    let fill: BackgroundInfo['fill'] = { from: 'none', kind: 'none' };
    for (const [sheet, from] of sheets) {
        const found = sheet ? fillOf(model, sheet, from, theme, clrMap) : undefined;
        if (found) { fill = found; break; }
    }
    const cover = coverBelow(model, slide, layout, master);
    return { fill, ...(cover ? { cover } : {}), showMasterSp: slide.showMasterSp };
}

/** A key that is equal for slides showing the same background. */
export function backgroundKey(bg: Omit<BackgroundInfo, 'sharedBy'>): string {
    return bg.cover ? `cover:${bg.cover.part}#${bg.cover.shape}` : `fill:${bg.fill.part ?? 'none'}`;
}

/** The background of every slide, in slide order, with sharedBy filled in. */
export function slideBackgrounds(model: PptxModel, theme: PptxTheme): BackgroundInfo[] {
    const list = model.slides.map((slide) => slideBackground(model, slide, theme));
    const counts = new Map<string, number>();
    for (const bg of list) counts.set(backgroundKey(bg), (counts.get(backgroundKey(bg)) ?? 0) + 1);
    return list.map((bg) => ({ ...bg, sharedBy: counts.get(backgroundKey(bg)) ?? 1 }));
}

/** The background in a few words: "master picture background.png", "slide picture s4/2", "layout solid #202020". */
export function backgroundLabel(bg: Omit<BackgroundInfo, 'sharedBy'>, slideNumber: number): string {
    const file = (part: string | undefined): string => (part ? ` ${part.slice(part.lastIndexOf('/') + 1)}` : '');
    if (bg.cover) return bg.cover.from === 'slide' ? `slide picture s${slideNumber}/${bg.cover.shape}` : `${bg.cover.from} picture${file(bg.cover.media)}`;
    if (bg.fill.from === 'none') return 'none';
    const detail = bg.fill.kind === 'picture' ? file(bg.fill.media) : bg.fill.color ? ` ${bg.fill.color}` : '';
    return `${bg.fill.from} ${bg.fill.kind}${detail}`;
}
