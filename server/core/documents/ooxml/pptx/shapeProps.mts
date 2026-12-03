/**
 * DrawingML properties as plain values, read from one element at a time: the
 * transform (a:xfrm, or p:xfrm of a graphic frame), fill, line, picture crop,
 * run properties (a:rPr / a:defRPr) and paragraph properties (a:pPr /
 * a:lvlNpPr). Nothing is inherited or resolved here; an absent property is
 * undefined. Colours stay references (srgb hex or scheme name) until
 * ./theme.mts resolves them.
 */
import { A_NS } from '../runText.mts';
import { attributeValue, childElements, firstChild, type XmlElement } from '../xmlSpans.mts';

export const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';

/** Position and size in EMU, rotation in degrees (clockwise). `ch` is a group's child frame. */
export interface Xfrm {
    x: number;
    y: number;
    w: number;
    h: number;
    rot?: number;
    flipH?: true;
    flipV?: true;
    ch?: { x: number; y: number; w: number; h: number };
}

export interface ColorRef {
    /** RRGGBB, upper case. */
    hex?: string;
    /** A scheme slot (accent1, tx1, bg1, dk2 ...). */
    scheme?: string;
    lumMod?: number;
    lumOff?: number;
}

export type FillKind = 'none' | 'solid' | 'gradient' | 'picture' | 'pattern' | 'group';

export interface Fill {
    kind: FillKind;
    color?: ColorRef;
    /** Relationship id of the picture of a picture fill. */
    embed?: string;
}

export interface Line {
    kind: FillKind;
    color?: ColorRef;
    /** Width in EMU. */
    width?: number;
}

/** Crop per edge as a fraction of the picture (a:srcRect l/t/r/b in 1/100000). */
export interface Crop { l: number; t: number; r: number; b: number }

export interface RunProps {
    face?: string;
    /** Points. */
    size?: number;
    bold?: boolean;
    color?: ColorRef;
}

export type Bullet = 'none' | 'char' | 'number' | 'picture';

export interface ParaProps {
    align?: string;
    bullet?: Bullet;
}

function num(el: XmlElement, name: string): number | undefined {
    const raw = attributeValue(el, name);
    const n = raw === undefined || raw === '' ? Number.NaN : Number(raw);
    return Number.isFinite(n) ? n : undefined;
}

function truthy(el: XmlElement, name: string): boolean | undefined {
    const raw = attributeValue(el, name);
    return raw === undefined ? undefined : raw === '1' || raw === 'true' || raw === 'on';
}

function offExt(off: XmlElement, ext: XmlElement, x: string, y: string): { x: number; y: number; w: number; h: number } {
    return { x: num(off, x) ?? 0, y: num(off, y) ?? 0, w: num(ext, 'cx') ?? 0, h: num(ext, 'cy') ?? 0 };
}

function turn(el: XmlElement): Pick<Xfrm, 'rot' | 'flipH' | 'flipV'> {
    const rot = num(el, 'rot');
    return { ...(rot ? { rot: rot / 60000 } : {}), ...(truthy(el, 'flipH') ? { flipH: true } : {}), ...(truthy(el, 'flipV') ? { flipV: true } : {}) };
}

/** a:xfrm (or p:xfrm): off/ext, rot, flips and a group's chOff/chExt. */
export function readXfrm(el: XmlElement | undefined): Xfrm | undefined {
    const off = el ? firstChild(el, 'off', A_NS) : undefined;
    const ext = el ? firstChild(el, 'ext', A_NS) : undefined;
    if (!el || !off || !ext) return undefined;
    const out: Xfrm = { ...offExt(off, ext, 'x', 'y'), ...turn(el) };
    const chOff = firstChild(el, 'chOff', A_NS);
    const chExt = firstChild(el, 'chExt', A_NS);
    if (chOff && chExt) out.ch = offExt(chOff, chExt, 'x', 'y');
    return out;
}

/** The shape properties element of a p:sp, p:pic, p:cxnSp (p:spPr) or p:grpSp (p:grpSpPr). */
export function spPrOf(el: XmlElement): XmlElement | undefined {
    return firstChild(el, el.local === 'grpSp' ? 'grpSpPr' : 'spPr', P_NS);
}

/** The transform of a shape element: p:xfrm for a graphic frame, else the one in its properties. */
export function xfrmOf(el: XmlElement): Xfrm | undefined {
    if (el.local === 'graphicFrame') return readXfrm(firstChild(el, 'xfrm', P_NS));
    const spPr = spPrOf(el);
    return spPr ? readXfrm(firstChild(spPr, 'xfrm', A_NS)) : undefined;
}

const COLOR_ELEMENTS = new Set(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr']);

/** The colour inside a fill element (a:solidFill, a:fontRef ...), undefined when none is readable. */
export function readColor(parent: XmlElement | undefined): ColorRef | undefined {
    const el = parent ? childElements(parent).find((c) => c.uri === A_NS && COLOR_ELEMENTS.has(c.local)) : undefined;
    if (!el) return undefined;
    const out: ColorRef = {};
    if (el.local === 'srgbClr') out.hex = (attributeValue(el, 'val') ?? '').toUpperCase();
    else if (el.local === 'sysClr') out.hex = (attributeValue(el, 'lastClr') ?? '000000').toUpperCase();
    else if (el.local === 'schemeClr') out.scheme = attributeValue(el, 'val') ?? '';
    else return undefined;
    const lumMod = firstChild(el, 'lumMod', A_NS);
    const lumOff = firstChild(el, 'lumOff', A_NS);
    if (lumMod) out.lumMod = (num(lumMod, 'val') ?? 100000) / 100000;
    if (lumOff) out.lumOff = (num(lumOff, 'val') ?? 0) / 100000;
    return out;
}

const FILL_KINDS: ReadonlyMap<string, FillKind> = new Map([
    ['noFill', 'none'], ['solidFill', 'solid'], ['gradFill', 'gradient'], ['blipFill', 'picture'], ['pattFill', 'pattern'], ['grpFill', 'group'],
]);

/** The first fill child of `parent` (spPr, bgPr, ln), undefined when it names none. */
export function readFill(parent: XmlElement | undefined): Fill | undefined {
    const el = parent ? childElements(parent).find((c) => c.uri === A_NS && FILL_KINDS.has(c.local)) : undefined;
    if (!el) return undefined;
    const kind = FILL_KINDS.get(el.local) as FillKind;
    const fill: Fill = { kind };
    if (kind === 'solid') {
        const color = readColor(el);
        if (color) fill.color = color;
    } else if (kind === 'gradient') {
        const gsLst = firstChild(el, 'gsLst', A_NS);
        const first = gsLst ? firstChild(gsLst, 'gs', A_NS) : undefined;
        const color = readColor(first);
        if (color) fill.color = color;
    } else if (kind === 'picture') {
        const blip = firstChild(el, 'blip', A_NS);
        const embed = blip ? blipEmbed(blip) : undefined;
        if (embed) fill.embed = embed;
    }
    return fill;
}

/** a:blip's r:embed. */
export function blipEmbed(blip: XmlElement): string | undefined {
    const attr = blip.attributes.find((a) => a.local === 'embed');
    return attr?.value || undefined;
}

/** The outline of a shape (a:ln in its properties). */
export function readLine(spPr: XmlElement | undefined): Line | undefined {
    const ln = spPr ? firstChild(spPr, 'ln', A_NS) : undefined;
    if (!ln) return undefined;
    const fill = readFill(ln);
    const width = num(ln, 'w');
    if (!fill && width === undefined) return undefined;
    const line: Line = { kind: fill?.kind ?? 'solid' };
    if (fill?.color) line.color = fill.color;
    if (width !== undefined) line.width = width;
    return line;
}

/** a:srcRect of a picture's blip fill, undefined when nothing is cropped. */
export function readCrop(blipFill: XmlElement | undefined): Crop | undefined {
    const rect = blipFill ? firstChild(blipFill, 'srcRect', A_NS) : undefined;
    if (!rect) return undefined;
    const crop = { l: (num(rect, 'l') ?? 0) / 100000, t: (num(rect, 't') ?? 0) / 100000, r: (num(rect, 'r') ?? 0) / 100000, b: (num(rect, 'b') ?? 0) / 100000 };
    return crop.l || crop.t || crop.r || crop.b ? crop : undefined;
}

/** a:rPr, a:defRPr or a:endParaRPr: face, size, bold and colour where given. */
export function readRunProps(el: XmlElement | undefined): RunProps {
    const out: RunProps = {};
    if (!el) return out;
    const sz = num(el, 'sz');
    if (sz !== undefined) out.size = sz / 100;
    const bold = truthy(el, 'b');
    if (bold !== undefined) out.bold = bold;
    const latin = firstChild(el, 'latin', A_NS);
    const face = latin ? attributeValue(latin, 'typeface') : undefined;
    if (face) out.face = face;
    const fill = readFill(el);
    if (fill?.color) out.color = fill.color;
    return out;
}

const BULLETS: ReadonlyMap<string, Bullet> = new Map([['buNone', 'none'], ['buChar', 'char'], ['buAutoNum', 'number'], ['buBlip', 'picture']]);

/** a:pPr or a:lvlNpPr: alignment and bullet kind where given. */
export function readParaProps(el: XmlElement | undefined): ParaProps {
    const out: ParaProps = {};
    if (!el) return out;
    const align = attributeValue(el, 'algn');
    if (align) out.align = align;
    const bullet = childElements(el).find((c) => c.uri === A_NS && BULLETS.has(c.local));
    if (bullet) out.bullet = BULLETS.get(bullet.local) as Bullet;
    return out;
}

/** The paragraph level (a:pPr lvl, 0-based). */
export function paragraphLevel(p: XmlElement): number {
    const pPr = firstChild(p, 'pPr', A_NS);
    const lvl = pPr ? num(pPr, 'lvl') : undefined;
    return lvl !== undefined && lvl >= 0 && lvl <= 8 ? Math.floor(lvl) : 0;
}

/** The a:lvl{n}pPr of a list style (a:lstStyle, p:titleStyle ...) for a 0-based level. */
export function levelProps(lstStyle: XmlElement | undefined, level: number): XmlElement | undefined {
    return lstStyle ? firstChild(lstStyle, `lvl${level + 1}pPr`, A_NS) : undefined;
}
