/**
 * DrawingML for the PowerPoint formatting operations: the values a model gives
 * (a colour as "#RRGGBB" or a theme slot such as "accent1", a box in percent
 * of the slide or in cm, a size in points) turned into what the file holds,
 * written through element patches (../elementPatch.mts) or, for a new shape or
 * picture, as one piece of markup.
 *
 *   parseColor / colorXml / writeSolidFill / writeColor   colours (a theme slot writes a:schemeClr,
 *                                                          so it follows a theme change)
 *   boxToEmu / lengthToEmu                                 positions and sizes
 *   cropToFill / imageAspect / writeCrop                   a picture's a:srcRect, so a picture fills
 *                                                          its frame without being stretched
 *   shapeXml / connectorXml / pictureXml                   new p:sp, p:cxnSp and p:pic elements
 *   DrawingPrefixes / prefixesAt                           the prefixes a part binds for p, a and r
 */
import type { ElementPatch } from '../elementPatch.mts';
import { A_NS, R_NS } from '../runText.mts';
import { escapeAttribute, escapeText, prefixFor, stripInvalidXmlChars, type XmlElement } from '../xmlSpans.mts';
import { P_NS, type Crop } from './shapeProps.mts';

export const EMU_PER_PT = 12700;
export const EMU_PER_CM = 360000;

export type Color = { hex: string } | { scheme: string };

const SCHEME_SLOTS = new Set([
    'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'dk1', 'lt1', 'dk2', 'lt2', 'tx1', 'tx2', 'bg1', 'bg2', 'hlink', 'folHlink',
]);
const NAMED: Readonly<Record<string, string>> = Object.freeze({ white: 'FFFFFF', black: '000000' });
const HEX = '0123456789ABCDEF';

/** "#1F2937", "1f2937", "accent2", "tx1", "white": a colour, or null for anything else. */
export function parseColor(value: unknown): Color | null {
    if (typeof value !== 'string') return null;
    const raw = value.trim();
    if (SCHEME_SLOTS.has(raw)) return { scheme: raw };
    const named = NAMED[raw.toLowerCase()];
    if (named) return { hex: named };
    const hex = (raw.startsWith('#') ? raw.slice(1) : raw).toUpperCase();
    if (hex.length !== 6 || ![...hex].every((c) => HEX.includes(c))) return null;
    return { hex };
}

/** The colour as text for a summary ("#1F2937", "accent2"). */
export function colorWord(color: Color): string {
    return 'scheme' in color ? color.scheme : `#${color.hex}`;
}

/** Child colour element of a fill patch (written from scratch), with an optional opacity (0..1). */
export function writeColor(fill: ElementPatch | null, color: Color, i: number, opacity?: number): void {
    const el = fill?.child('scheme' in color ? 'a:schemeClr' : 'a:srgbClr', i);
    el?.setAttribute('val', 'scheme' in color ? color.scheme : color.hex, i);
    if (opacity !== undefined && opacity < 1) el?.child('a:alpha', i)?.setAttribute('val', String(Math.round(opacity * 100000)), i);
}

/** A new a:solidFill of `parent` (any other fill of it removed). */
export function writeSolidFill(parent: ElementPatch | null, color: Color, i: number, opacity?: number): void {
    writeColor(parent?.child('a:solidFill', i, { fresh: true }) ?? null, color, i, opacity);
}

/** The markup of a colour element, with an optional opacity (0..1). */
export function colorXml(a: string, color: Color, opacity?: number): string {
    const [tag, val] = 'scheme' in color ? ['schemeClr', color.scheme] : ['srgbClr', color.hex];
    if (opacity === undefined || opacity >= 1) return `<${a}${tag} val="${val}"/>`;
    return `<${a}${tag} val="${val}"><${a}alpha val="${Math.round(opacity * 100000)}"/></${a}${tag}>`;
}

/* ---------------------------------------------------------------- units */

export type Unit = 'pct' | 'cm' | 'emu';
export const UNITS: readonly Unit[] = ['pct', 'cm', 'emu'];

export interface EmuBox { x: number; y: number; w: number; h: number }

/** One length in EMU: percent of the slide's width or height, centimetres or EMU. */
export function lengthToEmu(value: number, unit: Unit, along: number): number {
    if (unit === 'cm') return Math.round(value * EMU_PER_CM);
    if (unit === 'emu') return Math.round(value);
    return Math.round((value / 100) * along);
}

/** A partial box ({x?, y?, w?, h?}) in EMU, by the slide size. */
export function boxToEmu(box: Partial<EmuBox>, unit: Unit, size: { cx: number; cy: number }): Partial<EmuBox> {
    const out: Partial<EmuBox> = {};
    if (box.x !== undefined) out.x = lengthToEmu(box.x, unit, size.cx);
    if (box.y !== undefined) out.y = lengthToEmu(box.y, unit, size.cy);
    if (box.w !== undefined) out.w = lengthToEmu(box.w, unit, size.cx);
    if (box.h !== undefined) out.h = lengthToEmu(box.h, unit, size.cy);
    return out;
}

/** True when a box reaches more than 1% beyond the slide. */
export function isOffSlide(box: EmuBox, size: { cx: number; cy: number }): boolean {
    const tx = size.cx * 0.01;
    const ty = size.cy * 0.01;
    return box.x < -tx || box.y < -ty || box.x + box.w > size.cx + tx || box.y + box.h > size.cy + ty;
}

/* ---------------------------------------------------------------- picture crops */

/** The crop (fractions per edge) that shows a picture of `imageAspect` (w/h) filling a frame of `frameAspect` (w/h), centred. */
export function cropToFill(imageAspect: number, frameAspect: number): Crop {
    if (!(imageAspect > 0) || !(frameAspect > 0) || Math.abs(imageAspect - frameAspect) / frameAspect < 0.005) return { l: 0, t: 0, r: 0, b: 0 };
    if (imageAspect > frameAspect) {
        const cut = (1 - frameAspect / imageAspect) / 2;
        return { l: cut, t: 0, r: cut, b: 0 };
    }
    const cut = (1 - imageAspect / frameAspect) / 2;
    return { l: 0, t: cut, r: 0, b: cut };
}

/** The aspect (w/h) of the whole picture behind a frame shown with this crop. */
export function imageAspect(frame: { w: number; h: number }, crop: Crop | undefined): number {
    const c = crop ?? { l: 0, t: 0, r: 0, b: 0 };
    const w = frame.w / Math.max(0.01, 1 - c.l - c.r);
    const h = frame.h / Math.max(0.01, 1 - c.t - c.b);
    return h > 0 ? w / h : 1;
}

const cropAttr = (v: number): string | null => (Math.abs(v) < 0.00001 ? null : String(Math.round(v * 100000)));

/** a:srcRect of a blip fill patch set to `crop` (removed when nothing is cropped). */
export function writeCrop(blipFill: ElementPatch | null, crop: Crop, i: number): void {
    if (!blipFill) return;
    if (!crop.l && !crop.t && !crop.r && !crop.b) {
        blipFill.removeChild('a:srcRect', i);
        return;
    }
    const rect = blipFill.child('a:srcRect', i, { fresh: true });
    for (const edge of ['l', 't', 'r', 'b'] as const) {
        const v = cropAttr(crop[edge]);
        if (v !== null) rect?.setAttribute(edge, v, i);
    }
}

/** The markup of a:srcRect for a crop ('' when nothing is cropped). */
export function cropXml(a: string, crop: Crop): string {
    const attrs = (['l', 't', 'r', 'b'] as const).map((e) => [e, cropAttr(crop[e])] as const).filter(([, v]) => v !== null);
    return attrs.length ? `<${a}srcRect${attrs.map(([e, v]) => ` ${e}="${v}"`).join('')}/>` : '';
}

/* ---------------------------------------------------------------- new elements */

export interface DrawingPrefixes {
    /** "p:" / "a:" / "r:" as bound where the element is inserted ('' for a default namespace). */
    p: string;
    a: string;
    r: string;
    /** Namespace declarations the new element needs for prefixes not bound there. */
    declare: string;
}

/** The prefixes bound at `at` (the shape tree a new shape goes into). */
export function prefixesAt(at: XmlElement): DrawingPrefixes {
    const missing: string[] = [];
    const bound = (uri: string, canonical: string): string => {
        const found = prefixFor(at, uri);
        if (found === undefined) {
            missing.push(` xmlns:${canonical}="${uri}"`);
            return `${canonical}:`;
        }
        return found ? `${found}:` : '';
    };
    const p = bound(P_NS, 'p');
    const a = bound(A_NS, 'a');
    const r = bound(R_NS, 'r');
    return { p, a, r, declare: missing.join('') };
}

const xfrmXml = (a: string, box: EmuBox): string => `<${a}xfrm><${a}off x="${Math.round(box.x)}" y="${Math.round(box.y)}"/><${a}ext cx="${Math.max(0, Math.round(box.w))}" cy="${Math.max(0, Math.round(box.h))}"/></${a}xfrm>`;

export interface LineSpec { color?: Color; widthPt?: number; dash?: string }

/** a:ln markup: a colour line of a width, or no line. */
export function lineXml(a: string, line: LineSpec | 'none' | undefined): string {
    if (!line) return '';
    if (line === 'none') return `<${a}ln><${a}noFill/></${a}ln>`;
    const w = line.widthPt !== undefined ? ` w="${Math.round(line.widthPt * EMU_PER_PT)}"` : '';
    const fill = line.color ? `<${a}solidFill>${colorXml(a, line.color)}</${a}solidFill>` : '';
    const dash = line.dash ? `<${a}prstDash val="${escapeAttribute(line.dash)}"/>` : '';
    return `<${a}ln${w}>${fill}${dash}</${a}ln>`;
}

export interface RunSpec { font?: string; sizePt?: number; color?: Color; bold?: boolean; italic?: boolean }

/** a:rPr markup for a new run. */
export function runPropsXml(a: string, run: RunSpec, tag = 'rPr'): string {
    const attrs = ['lang="en-US"', run.sizePt ? `sz="${Math.round(run.sizePt * 100)}"` : '', run.bold ? 'b="1"' : '', run.italic ? 'i="1"' : '', 'dirty="0"'].filter(Boolean).join(' ');
    const fill = run.color ? `<${a}solidFill>${colorXml(a, run.color)}</${a}solidFill>` : '';
    const font = run.font ? `<${a}latin typeface="${escapeAttribute(run.font)}"/>` : '';
    return `<${a}${tag} ${attrs}${fill || font ? `>${fill}${font}</${a}${tag}>` : '/>'}`;
}

export interface TextSpec extends RunSpec { text: string; align?: string; anchor?: string }

/** p:txBody markup: insets, anchor, shrink to fit, one paragraph per line of `text`. */
export function textBodyXml(px: DrawingPrefixes, spec: TextSpec): string {
    const { p, a } = px;
    const anchor = spec.anchor ? ` anchor="${spec.anchor}"` : '';
    const pPr = spec.align ? `<${a}pPr algn="${spec.align}"/>` : '';
    const rPr = runPropsXml(a, spec);
    const paragraphs = stripInvalidXmlChars(spec.text).split('\n').map((line) => (line
        ? `<${a}p>${pPr}<${a}r>${rPr}<${a}t>${escapeText(line)}</${a}t></${a}r></${a}p>`
        : `<${a}p>${pPr}${runPropsXml(a, spec, 'endParaRPr')}</${a}p>`)).join('');
    return `<${p}txBody><${a}bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0"${anchor}><${a}normAutofit/></${a}bodyPr><${a}lstStyle/>${paragraphs}</${p}txBody>`;
}

export interface ShapeSpec {
    id: number;
    name: string;
    geometry: string;
    box: EmuBox;
    textBox?: boolean;
    fill?: Color | 'none';
    opacity?: number;
    line?: LineSpec | 'none';
    text?: TextSpec;
}

/** A new p:sp. */
export function shapeXml(px: DrawingPrefixes, s: ShapeSpec): string {
    const { p, a } = px;
    const fill = s.fill === 'none' ? `<${a}noFill/>` : s.fill ? `<${a}solidFill>${colorXml(a, s.fill, s.opacity)}</${a}solidFill>` : '';
    const nv = `<${p}nvSpPr><${p}cNvPr id="${s.id}" name="${escapeAttribute(s.name)}"/><${p}cNvSpPr${s.textBox ? ' txBox="1"' : ''}/><${p}nvPr/></${p}nvSpPr>`;
    const spPr = `<${p}spPr>${xfrmXml(a, s.box)}<${a}prstGeom prst="${s.geometry}"><${a}avLst/></${a}prstGeom>${fill}${lineXml(a, s.line)}</${p}spPr>`;
    const body = s.text ? textBodyXml(px, s.text) : '';
    return `<${p}sp${px.declare}>${nv}${spPr}${body}</${p}sp>`;
}

/** A new straight line (p:cxnSp). */
export function connectorXml(px: DrawingPrefixes, s: { id: number; name: string; box: EmuBox; line: LineSpec }): string {
    const { p, a } = px;
    const nv = `<${p}nvCxnSpPr><${p}cNvPr id="${s.id}" name="${escapeAttribute(s.name)}"/><${p}cNvCxnSpPr/><${p}nvPr/></${p}nvCxnSpPr>`;
    return `<${p}cxnSp${px.declare}>${nv}<${p}spPr>${xfrmXml(a, s.box)}<${a}prstGeom prst="line"><${a}avLst/></${a}prstGeom>${lineXml(a, s.line)}</${p}spPr></${p}cxnSp>`;
}

/** A new p:pic showing relationship `rId`, cropped by `crop`. */
export function pictureXml(px: DrawingPrefixes, s: { id: number; name: string; descr?: string; rId: string; box: EmuBox; crop: Crop }): string {
    const { p, a, r } = px;
    const descr = s.descr ? ` descr="${escapeAttribute(s.descr)}"` : '';
    const nv = `<${p}nvPicPr><${p}cNvPr id="${s.id}" name="${escapeAttribute(s.name)}"${descr}/><${p}cNvPicPr><${a}picLocks noChangeAspect="1"/></${p}cNvPicPr><${p}nvPr/></${p}nvPicPr>`;
    const blip = `<${p}blipFill><${a}blip ${r}embed="${s.rId}"/>${cropXml(a, s.crop)}<${a}stretch><${a}fillRect/></${a}stretch></${p}blipFill>`;
    return `<${p}pic${px.declare}>${nv}${blip}<${p}spPr>${xfrmXml(a, s.box)}<${a}prstGeom prst="rect"><${a}avLst/></${a}prstGeom></${p}spPr></${p}pic>`;
}
