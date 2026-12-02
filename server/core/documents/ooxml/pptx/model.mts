/**
 * A PowerPoint presentation read for inspect and edit: its slides in the order
 * of presentation.xml's slide list (not part-number order), each with its
 * layout name, hidden flag, shapes (id, name, kind, placeholder, autofit, the
 * reader's text per paragraph through ../runText.mts) and notes; and the notes
 * master. Masters and layouts are read for names only, never edited.
 */
import { OfficeFileError } from '../errors.mts';
import type { OoxmlPackage } from '../package.mts';
import { A_NS, readParagraph, R_NS, type ParagraphText } from '../runText.mts';
import { attributeValue, childElements, firstChild, getAttributeNS, type XmlDocument, type XmlElement } from '../xmlSpans.mts';

export const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const OD_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

export const PPTX_REL = Object.freeze({
    slide: `${OD_REL}slide`,
    slideLayout: `${OD_REL}slideLayout`,
    notesSlide: `${OD_REL}notesSlide`,
    notesMaster: `${OD_REL}notesMaster`,
});

const TABLE_URI = 'http://schemas.openxmlformats.org/drawingml/2006/table';
const CHART_URI = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

export type ShapeKind = 'text' | 'picture' | 'media' | 'chart' | 'table' | 'graphic' | 'connector';
export type Autofit = 'shrink' | 'grow' | 'none';

export interface PptxShape {
    id: string;
    name: string;
    kind: ShapeKind;
    placeholder?: { type: string; idx?: string };
    el: XmlElement;
    /** p:txBody of a text shape. */
    txBody?: XmlElement;
    autofit?: Autofit;
    /** Paragraphs of a text shape. */
    paragraphs: ParagraphText[];
    /** Rows of cells of a table, each cell its paragraphs. */
    cells?: ParagraphText[][][];
}

export interface PptxNotes {
    part: string;
    doc: XmlDocument;
    shapes: PptxShape[];
    body: PptxShape | undefined;
}

export interface PptxSlide {
    /** 1-based position in the slide list. */
    number: number;
    part: string;
    doc: XmlDocument;
    hidden: boolean;
    layoutName: string | undefined;
    shapes: PptxShape[];
    notes: PptxNotes | undefined;
}

export interface PptxModel {
    pkg: OoxmlPackage;
    slides: PptxSlide[];
    notesMasterPart: string | undefined;
}

function autofitOf(txBody: XmlElement): Autofit | undefined {
    const bodyPr = firstChild(txBody, 'bodyPr', A_NS);
    if (!bodyPr) return undefined;
    if (firstChild(bodyPr, 'normAutofit', A_NS)) return 'shrink';
    if (firstChild(bodyPr, 'spAutoFit', A_NS)) return 'grow';
    return firstChild(bodyPr, 'noAutofit', A_NS) ? 'none' : undefined;
}

function paragraphsOf(txBody: XmlElement | undefined): ParagraphText[] {
    return txBody ? childElements(txBody, 'p', A_NS).map((p) => readParagraph(p, 'drawing')) : [];
}

function nonVisual(el: XmlElement): { cNvPr: XmlElement | undefined; nvPr: XmlElement | undefined } {
    const nv = el.children.find((c): c is XmlElement => c.kind === 'element' && c.uri === P_NS && c.local.startsWith('nv'));
    return { cNvPr: nv ? firstChild(nv, 'cNvPr', P_NS) : undefined, nvPr: nv ? firstChild(nv, 'nvPr', P_NS) : undefined };
}

function graphicKind(el: XmlElement): { kind: ShapeKind; table?: XmlElement } {
    const graphic = firstChild(el, 'graphic', A_NS);
    const data = graphic ? firstChild(graphic, 'graphicData', A_NS) : undefined;
    const uri = data ? attributeValue(data, 'uri') : undefined;
    if (uri === TABLE_URI && data) return { kind: 'table', table: firstChild(data, 'tbl', A_NS) };
    return { kind: uri === CHART_URI ? 'chart' : 'graphic' };
}

function tableCells(tbl: XmlElement | undefined): ParagraphText[][][] {
    if (!tbl) return [];
    return childElements(tbl, 'tr', A_NS).map((tr) => childElements(tr, 'tc', A_NS).map((tc) => paragraphsOf(firstChild(tc, 'txBody', A_NS))));
}

function shapeKind(el: XmlElement, nvPr: XmlElement | undefined): { kind: ShapeKind; table?: XmlElement } | null {
    if (el.local === 'sp') return { kind: 'text' };
    if (el.local === 'cxnSp') return { kind: 'connector' };
    if (el.local === 'pic') {
        const media = nvPr && nvPr.children.some((c) => c.kind === 'element' && ['videoFile', 'audioFile'].includes(c.local));
        return { kind: media ? 'media' : 'picture' };
    }
    return el.local === 'graphicFrame' ? graphicKind(el) : null;
}

function readShape(el: XmlElement): PptxShape | null {
    const { cNvPr, nvPr } = nonVisual(el);
    const kind = shapeKind(el, nvPr);
    if (!kind || !cNvPr) return null;
    const ph = nvPr ? firstChild(nvPr, 'ph', P_NS) : undefined;
    const txBody = el.local === 'sp' ? firstChild(el, 'txBody', P_NS) : undefined;
    const shape: PptxShape = { id: attributeValue(cNvPr, 'id') ?? '', name: attributeValue(cNvPr, 'name') ?? '', kind: kind.kind, el, paragraphs: paragraphsOf(txBody) };
    if (ph) shape.placeholder = { type: attributeValue(ph, 'type') ?? 'body', ...(attributeValue(ph, 'idx') ? { idx: attributeValue(ph, 'idx') } : {}) };
    if (txBody) {
        shape.txBody = txBody;
        const autofit = autofitOf(txBody);
        if (autofit) shape.autofit = autofit;
    }
    if (kind.kind === 'table') shape.cells = tableCells(kind.table);
    return shape;
}

/** Every shape in a shape tree, groups and alternate content read through, in order. */
export function readShapes(tree: XmlElement, out: PptxShape[] = []): PptxShape[] {
    for (const child of tree.children) {
        if (child.kind !== 'element') continue;
        if (child.uri === MC_NS && child.local === 'AlternateContent') {
            const choice = firstChild(child, 'Choice', MC_NS);
            if (choice) readShapes(choice, out);
        } else if (child.uri === P_NS && child.local === 'grpSp') {
            readShapes(child, out);
        } else if (child.uri === P_NS) {
            const shape = readShape(child);
            if (shape) out.push(shape);
        }
    }
    return out;
}

/** The p:spTree of a slide, layout or notes part. */
export function shapeTree(doc: XmlDocument): XmlElement | undefined {
    const cSld = firstChild(doc.root, 'cSld', P_NS);
    return cSld ? firstChild(cSld, 'spTree', P_NS) : undefined;
}

function relTarget(pkg: OoxmlPackage, source: string, type: string): string | undefined {
    const rel = pkg.relationships(source).find((r) => r.type === type && !r.external && r.partName);
    return rel?.partName ? pkg.resolvePart(rel.partName) : undefined;
}

function readNotes(pkg: OoxmlPackage, part: string): PptxNotes {
    const doc = pkg.readXml(part);
    const tree = shapeTree(doc);
    const shapes = tree ? readShapes(tree) : [];
    return { part, doc, shapes, body: shapes.find((s) => s.placeholder?.type === 'body') };
}

function readSlide(pkg: OoxmlPackage, part: string, number: number): PptxSlide {
    const doc = pkg.readXml(part);
    const tree = shapeTree(doc);
    const layout = relTarget(pkg, part, PPTX_REL.slideLayout);
    const layoutCSld = layout ? firstChild(pkg.readXml(layout).root, 'cSld', P_NS) : undefined;
    const notesPart = relTarget(pkg, part, PPTX_REL.notesSlide);
    const show = attributeValue(doc.root, 'show');
    return {
        number, part, doc, hidden: show === '0' || show === 'false',
        layoutName: layoutCSld ? attributeValue(layoutCSld, 'name') : undefined,
        shapes: tree ? readShapes(tree) : [],
        notes: notesPart ? readNotes(pkg, notesPart) : undefined,
    };
}

/** Read the presentation; throws OfficeFileError for a package that is no presentation this module reads. */
export function openPptx(pkg: OoxmlPackage): PptxModel {
    if (pkg.format.family !== 'presentation') throw new OfficeFileError('unsupported_format', 'This file is not a PowerPoint presentation.', pkg.format.format);
    if (pkg.format.strict) throw new OfficeFileError('unsupported_format', 'This presentation is saved in the Strict Open XML format, which cannot be changed here. Save it as a normal PowerPoint presentation (.pptx) and try again.', 'strict');
    const main = pkg.format.mainPart;
    const root = pkg.readXml(main).root;
    const rels = new Map(pkg.relationships(main).filter((r) => !r.external && r.partName).map((r) => [r.id, r]));
    const list = firstChild(root, 'sldIdLst', P_NS);
    const slides: PptxSlide[] = [];
    for (const sldId of list ? childElements(list, 'sldId', P_NS) : []) {
        const rel = rels.get(getAttributeNS(sldId, R_NS, 'id')?.value ?? '');
        const part = rel?.partName ? pkg.resolvePart(rel.partName) : undefined;
        if (part) slides.push(readSlide(pkg, part, slides.length + 1));
    }
    return { pkg, slides, notesMasterPart: relTarget(pkg, main, PPTX_REL.notesMaster) };
}

/** The text of a shape: its paragraphs joined by line breaks. */
export function shapeText(shape: PptxShape): string {
    return shape.paragraphs.map((p) => p.text).join('\n');
}
