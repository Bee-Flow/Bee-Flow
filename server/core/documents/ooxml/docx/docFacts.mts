/**
 * Facts about a Word document's formatting, as plain data for the styles view, the selection
 * block and the review after an edit:
 *
 *   sectionFacts(model)            per section: page size and name, orientation, margins, text width
 *   tableFacts(model, sheet)       per body table: ref "t2", size, style, direct borders, width
 *   pictureFacts(model)            every picture (a pic:pic in a drawing) with its docPr id and name,
 *                                  the paragraph holding it, its size and whether it sits inline
 *   directOf(p)                    what a paragraph sets itself: paragraph properties and its runs'
 *   densityOf(model)               the share of body paragraphs with direct font, size, colour,
 *                                  spacing or indents (what clear_direct_formatting removes)
 *
 * Lengths: Word stores twips (1/20 pt; 567 per cm) and EMU (360000 per cm).
 */
import { attributeValue, descendants, type XmlElement } from '../xmlSpans.mts';
import { readParaLook, readRunLook, wNumber, type ParaLook, type RunLook } from './look.mts';
import type { DocxModel, DocxParagraph } from './model.mts';
import { columnCount, tableRows } from './tableGrid.mts';
import { inFallback, W_NS, wAncestor, wAttr, wChild, wChildren } from './wordXml.mts';

export const TWIPS_PER_CM = 567;
export const EMU_PER_CM = 360000;
const WP_NS = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const PIC_NS = 'http://schemas.openxmlformats.org/drawingml/2006/picture';

export const PAGE_SIZES: Readonly<Record<string, [number, number]>> = Object.freeze({
    A4: [11906, 16838], Letter: [12240, 15840], Legal: [12240, 20160], A3: [16838, 23811], A5: [8391, 11906],
});

export interface Margins { top: number; right: number; bottom: number; left: number; header: number; footer: number; gutter: number }

export interface SectionFact {
    number: number;
    sectPr: XmlElement;
    width: number;
    height: number;
    landscape: boolean;
    sizeName: string | undefined;
    margins: Margins;
    /** Twips between the left and right margin. */
    textWidth: number;
}

export interface TableFact {
    index: number;
    ref: string;
    el: XmlElement;
    rows: number;
    columns: number;
    styleId: string | undefined;
    directBorders: boolean;
    /** Twips, when the table states it or its grid adds up; undefined for "auto" / percentage widths. */
    width: number | undefined;
}

export interface PictureFact {
    id: string;
    name: string;
    drawing: XmlElement;
    /** wp:inline or wp:anchor. */
    frame: XmlElement;
    extent: XmlElement | undefined;
    docPr: XmlElement | undefined;
    pic: XmlElement;
    paragraph: DocxParagraph | undefined;
    part: string;
    cx: number;
    cy: number;
    inline: boolean;
}

export const cm = (twips: number): number => Math.round((twips / TWIPS_PER_CM) * 10) / 10;
export const refOf = (p: DocxParagraph): string => `p:${p.id}`;

function sizeNameOf(w: number, h: number): string | undefined {
    const [short, long] = w < h ? [w, h] : [h, w];
    return Object.keys(PAGE_SIZES).find((name) => {
        const [sw, sh] = PAGE_SIZES[name] as [number, number];
        return Math.abs(sw - short) <= 30 && Math.abs(sh - long) <= 30;
    });
}

function marginsOf(sectPr: XmlElement): Margins {
    const pgMar = wChild(sectPr, 'pgMar');
    const at = (local: string, fallback: number): number => wNumber(pgMar, local) ?? fallback;
    return { top: at('top', 1440), right: at('right', 1440), bottom: at('bottom', 1440), left: at('left', 1440), header: at('header', 720), footer: at('footer', 720), gutter: at('gutter', 0) };
}

/** The section properties of the body in order (the last is the body's own). */
export function sectionElements(model: DocxModel): XmlElement[] {
    return [...descendants(model.body.doc.root, 'sectPr', W_NS)]
        .filter((s) => !inFallback(s) && (s.parent?.local === 'pPr' || s.parent?.local === 'body'));
}

export function sectionFacts(model: DocxModel): SectionFact[] {
    return sectionElements(model).map((sectPr, n) => {
        const pgSz = wChild(sectPr, 'pgSz');
        const width = wNumber(pgSz, 'w') ?? 12240;
        const height = wNumber(pgSz, 'h') ?? 15840;
        const margins = marginsOf(sectPr);
        return {
            number: n + 1, sectPr, width, height, landscape: (pgSz ? wAttr(pgSz, 'orient') === 'landscape' : false) || width > height,
            sizeName: sizeNameOf(width, height), margins, textWidth: width - margins.left - margins.right - margins.gutter,
        };
    });
}

function tableWidth(tbl: XmlElement): number | undefined {
    const tblW = wChild(wChild(tbl, 'tblPr'), 'tblW');
    const type = tblW ? wAttr(tblW, 'type') : undefined;
    if (tblW && type === 'dxa') return wNumber(tblW, 'w');
    const grid = wChildren(wChild(tbl, 'tblGrid') ?? tbl, 'gridCol').map((g) => wNumber(g, 'w') ?? 0);
    const sum = grid.reduce((a, b) => a + b, 0);
    return type === 'pct' || !sum ? undefined : sum;
}

export function tableFacts(model: DocxModel): TableFact[] {
    return model.tables.map((el, n) => {
        const tblPr = wChild(el, 'tblPr');
        const style = wChild(tblPr, 'tblStyle');
        return {
            index: n + 1, ref: `t${n + 1}`, el, rows: tableRows(el).length, columns: columnCount(el),
            styleId: style ? wAttr(style, 'val') : undefined, directBorders: Boolean(wChild(tblPr, 'tblBorders')), width: tableWidth(el),
        };
    });
}

function pictureOf(model: DocxModel, part: string, drawing: XmlElement): PictureFact | undefined {
    const frame = drawing.children.find((c): c is XmlElement => c.kind === 'element' && c.uri === WP_NS && (c.local === 'inline' || c.local === 'anchor'));
    const pic = frame ? descendants(frame, 'pic', PIC_NS).next().value : undefined;
    if (!frame || !pic) return undefined;
    const extent = frame.children.find((c): c is XmlElement => c.kind === 'element' && c.uri === WP_NS && c.local === 'extent');
    const docPr = frame.children.find((c): c is XmlElement => c.kind === 'element' && c.uri === WP_NS && c.local === 'docPr');
    const p = wAncestor(drawing, 'p');
    const number = (el: XmlElement | undefined, name: string): number => Number(el ? attributeValue(el, name) : 0) || 0;
    return {
        id: docPr ? attributeValue(docPr, 'id') ?? '' : '', name: docPr ? attributeValue(docPr, 'name') ?? '' : '',
        drawing, frame, extent, docPr, pic, paragraph: p ? model.byElement.get(p) : undefined, part,
        cx: number(extent, 'cx'), cy: number(extent, 'cy'), inline: frame.local === 'inline',
    };
}

export function pictureFacts(model: DocxModel): PictureFact[] {
    const out: PictureFact[] = [];
    for (const story of model.stories) {
        for (const drawing of descendants(story.doc.root, 'drawing', W_NS)) {
            if (inFallback(drawing)) continue;
            const fact = pictureOf(model, story.part, drawing);
            if (fact) out.push(fact);
        }
    }
    return out;
}

/** The runs of a paragraph that show text, each once, in order. */
export function textRuns(p: DocxParagraph): XmlElement[] {
    const out: XmlElement[] = [];
    for (const piece of p.pt.pieces) if (piece.run.local === 'r' && !out.includes(piece.run)) out.push(piece.run);
    return out;
}

/** True for a run inside a hyperlink (its look is the link's, kept by clear_direct_formatting). */
export const inHyperlink = (run: XmlElement): boolean => wAncestor(run, 'hyperlink') !== null;

export interface DirectFormatting {
    para: ParaLook;
    /** Direct run looks of the text runs outside hyperlinks, with their character counts. */
    runs: Array<{ look: RunLook; chars: number; style: string | undefined }>;
    kinds: Set<DirectKind>;
}

export type DirectKind = 'font' | 'size' | 'color' | 'spacing' | 'indent' | 'align' | 'bold' | 'italic';

function runChars(p: DocxParagraph, run: XmlElement): number {
    return p.pt.pieces.filter((x) => x.run === run).reduce((n, x) => n + x.text.length, 0);
}

function runKinds(kinds: Set<DirectKind>, look: RunLook): void {
    if (look.font || look.themeFont) kinds.add('font');
    if (look.size !== undefined) kinds.add('size');
    if (look.color) kinds.add('color');
    if (look.bold) kinds.add('bold');
    if (look.italic) kinds.add('italic');
}

/** What a paragraph sets itself, without its style (theme font names resolved with `theme`). */
export function directOf(p: DocxParagraph, theme: Parameters<typeof readRunLook>[1]): DirectFormatting {
    const pPr = wChild(p.el, 'pPr');
    const para = readParaLook(pPr);
    const kinds = new Set<DirectKind>();
    if (para.before !== undefined || para.after !== undefined || para.line !== undefined) kinds.add('spacing');
    if (para.indentLeft !== undefined || para.firstLine !== undefined) kinds.add('indent');
    if (para.align) kinds.add('align');
    const runs: DirectFormatting['runs'] = [];
    for (const run of textRuns(p)) {
        if (inHyperlink(run)) continue;
        const rPr = wChild(run, 'rPr');
        const look = readRunLook(rPr, theme);
        runKinds(kinds, look);
        const rStyle = wChild(rPr, 'rStyle');
        runs.push({ look, chars: runChars(p, run), style: rStyle ? wAttr(rStyle, 'val') : undefined });
    }
    return { para, runs, kinds };
}

export const CLEARABLE: readonly DirectKind[] = ['font', 'size', 'color', 'spacing', 'indent'];

export interface Density {
    paragraphs: number;
    /** Paragraphs with any clearable direct formatting. */
    direct: number;
    byKind: Record<DirectKind, number>;
}

/** Direct formatting over the body paragraphs that hold text. */
export function densityOf(model: DocxModel, theme: Parameters<typeof readRunLook>[1]): Density {
    const byKind: Record<DirectKind, number> = { font: 0, size: 0, color: 0, spacing: 0, indent: 0, align: 0, bold: 0, italic: 0 };
    let paragraphs = 0;
    let direct = 0;
    for (const p of model.body.paragraphs) {
        if (!p.pt.text.trim()) continue;
        paragraphs += 1;
        const { kinds } = directOf(p, theme);
        for (const kind of kinds) byKind[kind] += 1;
        if (CLEARABLE.some((k) => kinds.has(k))) direct += 1;
    }
    return { paragraphs, direct, byKind };
}
