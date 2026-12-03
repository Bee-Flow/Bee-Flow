/**
 * A presentation as plain data for the layout view, the selection block and
 * the hit map: per slide its background and its shapes with a ref ("s2/7" =
 * slide 2, shape id 7), a role guess, the resolved box as fractions of the
 * slide, the text look (./textStyle.mts), fill, line and picture details;
 * plus the slide size, the theme, themeCoverage and the per-slide and
 * cross-slide layout facts (./layoutFacts.mts). Holds no XML, so it can cross
 * a thread and be passed to pure functions.
 */
import type { OoxmlPackage } from '../package.mts';
import { A_NS } from '../runText.mts';
import { attributeValue, descendants } from '../xmlSpans.mts';
import { slideBackgrounds, type BackgroundInfo } from './background.mts';
import { fractionBox, inheritedFrom, resolveBox, type ResolvedBox } from './geometry.mts';
import { consistencyOf, guessRoles, slideFacts, type RoleBoxes, type SlideFacts } from './layoutFacts.mts';
import {
    openPptx, partsBelow, shapeText, type Autofit, type PptxModel, type PptxShape, type PptxSheet, type PptxSlide, type ShapeKind,
} from './model.mts';
import type { Fill, Line } from './shapeProps.mts';
import { textLook, type StyleContext, type TextLook } from './textStyle.mts';
import { readTheme, resolveColor, themeCoverage, type CoverageSample, type PptxTheme, type ThemeCoverage } from './theme.mts';

export type Frac = [number, number, number, number];

export type Role = 'title' | 'subtitle' | 'body' | 'picture' | 'footer' | 'number' | 'decoration' | 'background' | 'table' | 'chart' | 'media' | 'graphic';

export interface DeckShape {
    /** "s<slide>/<shape id>". */
    ref: string;
    slide: number;
    id: string;
    name: string;
    kind: ShapeKind;
    placeholder?: { type: string; idx?: string };
    role: Role;
    /** The text, paragraphs joined by "\n"; '' for none. */
    text: string;
    /** [x, y, w, h] as fractions of the slide, before rotation. */
    box?: Frac;
    /** The axis-aligned box around a rotated shape. */
    bbox?: Frac;
    rot?: number;
    flipH?: true;
    flipV?: true;
    /** Set when the box is inherited from the layout or master placeholder. */
    from?: 'layout' | 'master';
    /** Id of the innermost group the shape is in. */
    group?: string;
    /** Paint order on the slide, 0 = bottom. */
    z: number;
    look?: TextLook;
    autofit?: Autofit;
    /** #RRGGBB, or none / gradient / picture / pattern. */
    fill?: string;
    /** "#RRGGBB 1pt" or "none". */
    line?: string;
    picture?: { media?: string; crop?: Frac; aspect?: number };
    /** True when the text holds a slide-number field. */
    slideNumberField?: true;
}

/** A shape of the layout or master the slide shows under its own (placeholders excluded: they draw nothing). */
export interface Underlay {
    from: 'layout' | 'master';
    kind: ShapeKind;
    box: Frac;
    fill?: string;
    text?: string;
}

export interface DeckSlide {
    number: number;
    hidden: boolean;
    layout?: string;
    background: BackgroundInfo;
    shapes: DeckShape[];
    /** Layout and master shapes drawn under the slide's own, bottom first. */
    under: Underlay[];
    notes?: string;
    facts: SlideFacts;
}

export interface Deck {
    slideSize: { cx: number; cy: number };
    theme: PptxTheme;
    coverage: ThemeCoverage;
    layouts: Array<{ name: string; slides: number[] }>;
    slides: DeckSlide[];
    consistency: RoleBoxes[];
}

function colorWord(fill: Fill | Line | undefined, ctx: StyleContext, samples: CoverageSample[] | undefined): string | undefined {
    if (!fill) return undefined;
    if (fill.kind !== 'solid') return fill.kind;
    if (samples && fill.color) samples.push({ kind: 'fill', colorThemed: Boolean(fill.color.scheme) });
    return resolveColor(fill.color, ctx.theme, ctx.clrMap) ?? 'solid';
}

function lineWord(line: Line | undefined, ctx: StyleContext): string | undefined {
    const color = colorWord(line, ctx, undefined);
    if (!line || !color) return undefined;
    return color === 'none' ? 'none' : `${color}${line.width ? ` ${Math.round((line.width / 12700) * 4) / 4}pt` : ''}`;
}

function hasSlideNumber(shape: PptxShape): boolean {
    for (const fld of descendants(shape.el, 'fld', A_NS)) if (attributeValue(fld, 'type') === 'slidenum') return true;
    return false;
}

function pictureFacts(shape: PptxShape, box: { w: number; h: number } | undefined): DeckShape['picture'] {
    const crop = shape.picture?.crop;
    return {
        ...(shape.picture?.media ? { media: shape.picture.media } : {}),
        ...(crop ? { crop: [crop.l, crop.t, crop.r, crop.b] as Frac } : {}),
        ...(box && box.h > 0 ? { aspect: Math.round((box.w / box.h) * 100) / 100 } : {}),
    };
}

function addText(out: DeckShape, shape: PptxShape, ctx: StyleContext, samples: CoverageSample[]): void {
    const look = textLook(shape, ctx, samples);
    if (look) out.look = look;
    const inherited = inheritedFrom(shape, ctx.layout, ctx.master);
    const autofit = shape.autofit ?? inherited.layout?.autofit ?? inherited.master?.autofit;
    if (autofit) out.autofit = autofit;
}

function addBox(out: DeckShape, box: ResolvedBox, size: PptxModel['slideSize']): void {
    out.box = fractionBox(box, size);
    if (box.rot) { out.rot = Math.round(box.rot * 10) / 10; out.bbox = fractionBox(box.bbox, size); }
    if (box.flipH) out.flipH = true;
    if (box.flipV) out.flipV = true;
    if (box.from !== 'own') out.from = box.from;
}

function deckShape(model: PptxModel, slide: PptxSlide, shape: PptxShape, ctx: StyleContext, samples: CoverageSample[]): DeckShape {
    const { layout, master } = ctx;
    const out: DeckShape = { ref: `s${slide.number}/${shape.id}`, slide: slide.number, id: shape.id, name: shape.name, kind: shape.kind, role: 'body', text: shapeText(shape), z: shape.z };
    if (shape.placeholder) out.placeholder = shape.placeholder;
    if (shape.cells) out.text = shape.cells.map((row) => row.map((cell) => cell.map((p) => p.text).join(' ')).join(' | ')).join('\n');
    const box = resolveBox(shape, layout, master);
    if (box) addBox(out, box, model.slideSize);
    if (shape.group) out.group = shape.group.id;
    addText(out, shape, ctx, samples);
    const fill = colorWord(shape.fill, ctx, samples);
    if (fill) out.fill = fill;
    const line = lineWord(shape.line, ctx);
    if (line) out.line = line;
    if (shape.kind === 'picture' || shape.kind === 'media') out.picture = pictureFacts(shape, box);
    if (hasSlideNumber(shape)) out.slideNumberField = true;
    return out;
}

function underOf(model: PptxModel, slide: PptxSlide, ctx: StyleContext): Underlay[] {
    const out: Underlay[] = [];
    const add = (sheet: PptxSheet, from: Underlay['from']): void => {
        for (const shape of sheet.shapes) {
            const box = shape.placeholder ? undefined : resolveBox(shape, undefined, from === 'layout' ? ctx.master : undefined);
            if (!box) continue;
            const fill = colorWord(shape.fill, ctx, undefined);
            const text = shapeText(shape).trim();
            out.push({ from, kind: shape.kind, box: fractionBox(box.bbox, model.slideSize), ...(fill ? { fill } : {}), ...(text ? { text: text.slice(0, 40) } : {}) });
        }
    };
    const showLayout = slide.showMasterSp;
    if (showLayout && ctx.master && (ctx.layout?.showMasterSp ?? true)) add(ctx.master, 'master');
    if (showLayout && ctx.layout) add(ctx.layout, 'layout');
    return out;
}

function notesOf(slide: PptxSlide): string | undefined {
    const body = slide.notes?.body;
    const text = body ? shapeText(body).trim() : '';
    return text || undefined;
}

function layoutsInUse(model: PptxModel): Deck['layouts'] {
    const byName = new Map<string, number[]>();
    for (const slide of model.slides) {
        const name = slide.layoutName ?? '(none)';
        byName.set(name, [...(byName.get(name) ?? []), slide.number]);
    }
    return [...byName].map(([name, slides]) => ({ name, slides }));
}

/** The deck of an opened presentation model. */
export function deckOf(model: PptxModel): Deck {
    const firstMaster = model.masters.values().next().value;
    const theme = readTheme(model.pkg, firstMaster?.themePart);
    const backgrounds = slideBackgrounds(model, theme);
    const samples: CoverageSample[] = [];
    const slides = model.slides.map((slide, i): DeckSlide => {
        const { layout, master } = partsBelow(model, slide);
        const masterTheme = master && master !== firstMaster ? readTheme(model.pkg, master.themePart) : theme;
        const ctx: StyleContext = { layout, master, theme: masterTheme, clrMap: master?.clrMap ?? {} };
        const shapes = slide.shapes.map((shape) => deckShape(model, slide, shape, ctx, samples));
        guessRoles(shapes);
        const notes = notesOf(slide);
        return {
            number: slide.number, hidden: slide.hidden, ...(slide.layoutName ? { layout: slide.layoutName } : {}),
            background: backgrounds[i] as BackgroundInfo, shapes, under: underOf(model, slide, ctx), ...(notes ? { notes } : {}), facts: slideFacts(shapes, model.slideSize),
        };
    });
    return { slideSize: model.slideSize, theme, coverage: themeCoverage(samples), layouts: layoutsInUse(model), slides, consistency: consistencyOf(slides) };
}

/** The deck of a package. */
export function readDeck(pkg: OoxmlPackage): Deck {
    return deckOf(openPptx(pkg));
}

/** Parse "s2/7" into slide and shape id; null for anything else. */
export function parseRef(ref: unknown): { slide: number; shape: string } | null {
    if (typeof ref !== 'string' || !ref.startsWith('s')) return null;
    const slash = ref.indexOf('/');
    const slide = Number(ref.slice(1, slash < 0 ? undefined : slash));
    const shape = slash < 0 ? '' : ref.slice(slash + 1);
    return Number.isInteger(slide) && slide > 0 && shape ? { slide, shape } : null;
}

/** The shape a ref names, or undefined. */
export function shapeByRef(deck: Deck, ref: string): DeckShape | undefined {
    const parsed = parseRef(ref);
    return parsed ? deck.slides[parsed.slide - 1]?.shapes.find((s) => s.id === parsed.shape) : undefined;
}
