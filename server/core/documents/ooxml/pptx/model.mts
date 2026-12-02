/**
 * A PowerPoint presentation read for inspect and edit: its slides in the order
 * of presentation.xml's slide list (not part-number order), each with its
 * layout, hidden flag, shapes and notes; the slide size; and every layout and
 * master the slides use, each read once per package. A shape carries its id,
 * name, kind, placeholder (type defaults to "obj", as the schema says), own
 * transform, group chain, paint order, fill, line, picture crop and media part,
 * autofit and the reader's text per paragraph (../runText.mts). Nothing is
 * resolved here: inherited boxes are ./geometry.mts, colours and fonts
 * ./theme.mts and ./textStyle.mts. Masters and layouts are never edited.
 */
import { OfficeFileError } from '../errors.mts';
import type { OoxmlPackage } from '../package.mts';
import { A_NS, readParagraph, R_NS, type ParagraphText } from '../runText.mts';
import { attributeValue, childElements, firstChild, getAttributeNS, type XmlDocument, type XmlElement } from '../xmlSpans.mts';
import {
    blipEmbed, P_NS, readCrop, readFill, readLine, spPrOf, xfrmOf, type Crop, type Fill, type Line, type Xfrm,
} from './shapeProps.mts';

export { P_NS };
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const OD_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

export const PPTX_REL = Object.freeze({
    slide: `${OD_REL}slide`,
    slideLayout: `${OD_REL}slideLayout`,
    notesSlide: `${OD_REL}notesSlide`,
    notesMaster: `${OD_REL}notesMaster`,
    slideMaster: `${OD_REL}slideMaster`,
    theme: `${OD_REL}theme`,
    image: `${OD_REL}image`,
});

/** The slide size when presentation.xml names none (4:3, 25.4 x 19.05 cm). */
export const DEFAULT_SLIDE_SIZE = Object.freeze({ cx: 9144000, cy: 6858000 });

const TABLE_URI = 'http://schemas.openxmlformats.org/drawingml/2006/table';
const CHART_URI = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

export type ShapeKind = 'text' | 'picture' | 'media' | 'chart' | 'table' | 'graphic' | 'connector';
export type Autofit = 'shrink' | 'grow' | 'none';

/** A p:grpSp a shape sits in; `parent` is the group around it. */
export interface PptxGroup {
    id: string;
    name: string;
    xfrm: Xfrm | undefined;
    parent: PptxGroup | undefined;
}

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
    /** Paint order in its part, 0 = bottom; groups count through. */
    z: number;
    /** The shape's own transform; undefined when it inherits one (a placeholder) or has none. */
    xfrm?: Xfrm;
    /** The innermost group around the shape. */
    group?: PptxGroup;
    fill?: Fill;
    line?: Line;
    /** A picture: its relationship, media part and crop. */
    picture?: { embed?: string; media?: string; crop?: Crop };
}

export interface PptxNotes {
    part: string;
    doc: XmlDocument;
    shapes: PptxShape[];
    body: PptxShape | undefined;
}

/** What a slide, layout and master have in common. */
export interface PptxSheet {
    part: string;
    doc: XmlDocument;
    shapes: PptxShape[];
    /** p:cSld/p:bg, when the part sets its own background. */
    bg: XmlElement | undefined;
    /** False when the part hides the shapes of the parts below it (showMasterSp="0"). */
    showMasterSp: boolean;
}

export interface PptxMaster extends PptxSheet {
    themePart: string | undefined;
    /** p:clrMap: bg1/tx1/bg2/tx2/... to scheme slots. */
    clrMap: Record<string, string>;
    /** p:txStyles (titleStyle, bodyStyle, otherStyle). */
    txStyles: XmlElement | undefined;
}

export interface PptxLayout extends PptxSheet {
    name: string | undefined;
    masterPart: string | undefined;
}

export interface PptxSlide extends PptxSheet {
    /** 1-based position in the slide list. */
    number: number;
    hidden: boolean;
    layoutName: string | undefined;
    layoutPart: string | undefined;
    notes: PptxNotes | undefined;
}

export interface PptxModel {
    pkg: OoxmlPackage;
    slides: PptxSlide[];
    notesMasterPart: string | undefined;
    /** p:sldSz in EMU. */
    slideSize: { cx: number; cy: number };
    layouts: Map<string, PptxLayout>;
    masters: Map<string, PptxMaster>;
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

/** Media part of a relationship id, in the part the shapes come from. */
export type MediaResolver = (rId: string) => string | undefined;

interface TreeWalk {
    out: PptxShape[];
    z: number;
    media: MediaResolver | undefined;
}

function pictureOf(el: XmlElement, media: MediaResolver | undefined): PptxShape['picture'] {
    const blipFill = firstChild(el, 'blipFill', P_NS);
    const blip = blipFill ? firstChild(blipFill, 'blip', A_NS) : undefined;
    const embed = blip ? blipEmbed(blip) : undefined;
    const crop = readCrop(blipFill);
    const mediaPart = embed && media ? media(embed) : undefined;
    return { ...(embed ? { embed } : {}), ...(mediaPart ? { media: mediaPart } : {}), ...(crop ? { crop } : {}) };
}

function addLooks(shape: PptxShape, el: XmlElement, walk: TreeWalk): void {
    const xfrm = xfrmOf(el);
    if (xfrm) shape.xfrm = xfrm;
    const spPr = spPrOf(el);
    const fill = readFill(spPr);
    if (fill) shape.fill = fill;
    const line = readLine(spPr);
    if (line) shape.line = line;
    if (shape.kind === 'picture' || shape.kind === 'media') shape.picture = pictureOf(el, walk.media);
}

function readShape(el: XmlElement, walk: TreeWalk, group: PptxGroup | undefined): PptxShape | null {
    const { cNvPr, nvPr } = nonVisual(el);
    const kind = shapeKind(el, nvPr);
    if (!kind || !cNvPr) return null;
    const ph = nvPr ? firstChild(nvPr, 'ph', P_NS) : undefined;
    const txBody = el.local === 'sp' ? firstChild(el, 'txBody', P_NS) : undefined;
    const shape: PptxShape = { id: attributeValue(cNvPr, 'id') ?? '', name: attributeValue(cNvPr, 'name') ?? '', kind: kind.kind, el, paragraphs: paragraphsOf(txBody), z: walk.z };
    walk.z += 1;
    if (ph) shape.placeholder = { type: attributeValue(ph, 'type') ?? 'obj', ...(attributeValue(ph, 'idx') ? { idx: attributeValue(ph, 'idx') } : {}) };
    if (txBody) {
        shape.txBody = txBody;
        const autofit = autofitOf(txBody);
        if (autofit) shape.autofit = autofit;
    }
    if (kind.kind === 'table') shape.cells = tableCells(kind.table);
    if (group) shape.group = group;
    addLooks(shape, el, walk);
    return shape;
}

function readGroup(el: XmlElement, parent: PptxGroup | undefined): PptxGroup {
    const { cNvPr } = nonVisual(el);
    return { id: cNvPr ? attributeValue(cNvPr, 'id') ?? '' : '', name: cNvPr ? attributeValue(cNvPr, 'name') ?? '' : '', xfrm: xfrmOf(el), parent };
}

function walkTree(tree: XmlElement, walk: TreeWalk, group: PptxGroup | undefined): void {
    for (const child of tree.children) {
        if (child.kind !== 'element') continue;
        if (child.uri === MC_NS && child.local === 'AlternateContent') {
            const choice = firstChild(child, 'Choice', MC_NS);
            if (choice) walkTree(choice, walk, group);
        } else if (child.uri === P_NS && child.local === 'grpSp') {
            walkTree(child, walk, readGroup(child, group));
        } else if (child.uri === P_NS) {
            const shape = readShape(child, walk, group);
            if (shape) walk.out.push(shape);
        }
    }
}

/** Every shape in a shape tree in paint order, groups and alternate content read through (each shape keeps its group chain). */
export function readShapes(tree: XmlElement, media?: MediaResolver): PptxShape[] {
    const walk: TreeWalk = { out: [], z: 0, media };
    walkTree(tree, walk, undefined);
    return walk.out;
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

function mediaResolver(pkg: OoxmlPackage, part: string): MediaResolver {
    const byId = new Map(pkg.relationships(part).filter((r) => !r.external && r.partName).map((r) => [r.id, r.partName as string]));
    return (rId) => {
        const target = byId.get(rId);
        return target && pkg.hasPart(target) ? pkg.resolvePart(target) : undefined;
    };
}

function isOff(el: XmlElement, name: string): boolean {
    const v = attributeValue(el, name);
    return v === '0' || v === 'false';
}

/** The shared reading of a slide, layout or master part. */
function readSheet(pkg: OoxmlPackage, part: string): { sheet: PptxSheet; name: string | undefined } {
    const doc = pkg.readXml(part);
    const cSld = firstChild(doc.root, 'cSld', P_NS);
    const tree = cSld ? firstChild(cSld, 'spTree', P_NS) : undefined;
    const sheet = { part, doc, shapes: tree ? readShapes(tree, mediaResolver(pkg, part)) : [], bg: cSld ? firstChild(cSld, 'bg', P_NS) : undefined, showMasterSp: !isOff(doc.root, 'showMasterSp') };
    return { sheet, name: cSld ? attributeValue(cSld, 'name') : undefined };
}

function readNotes(pkg: OoxmlPackage, part: string): PptxNotes {
    const doc = pkg.readXml(part);
    const tree = shapeTree(doc);
    const shapes = tree ? readShapes(tree) : [];
    return { part, doc, shapes, body: shapes.find((s) => s.placeholder?.type === 'body') };
}

function clrMapOf(root: XmlElement): Record<string, string> {
    const el = firstChild(root, 'clrMap', P_NS);
    return el ? Object.fromEntries(el.attributes.filter((a) => !a.prefix && a.name !== 'xmlns').map((a) => [a.local, a.value])) : {};
}

interface PartCache {
    layouts: Map<string, PptxLayout>;
    masters: Map<string, PptxMaster>;
}

function masterOf(pkg: OoxmlPackage, cache: PartCache, part: string): PptxMaster {
    const known = cache.masters.get(part);
    if (known) return known;
    const { sheet } = readSheet(pkg, part);
    const master: PptxMaster = { ...sheet, themePart: relTarget(pkg, part, PPTX_REL.theme), clrMap: clrMapOf(sheet.doc.root), txStyles: firstChild(sheet.doc.root, 'txStyles', P_NS) };
    cache.masters.set(part, master);
    return master;
}

function layoutOf(pkg: OoxmlPackage, cache: PartCache, part: string): PptxLayout {
    const known = cache.layouts.get(part);
    if (known) return known;
    const { sheet, name } = readSheet(pkg, part);
    const masterPart = relTarget(pkg, part, PPTX_REL.slideMaster);
    if (masterPart) masterOf(pkg, cache, masterPart);
    const layout: PptxLayout = { ...sheet, name, masterPart };
    cache.layouts.set(part, layout);
    return layout;
}

function readSlide(pkg: OoxmlPackage, cache: PartCache, part: string, number: number): PptxSlide {
    const { sheet } = readSheet(pkg, part);
    const layoutPart = relTarget(pkg, part, PPTX_REL.slideLayout);
    const layout = layoutPart ? layoutOf(pkg, cache, layoutPart) : undefined;
    const notesPart = relTarget(pkg, part, PPTX_REL.notesSlide);
    return {
        ...sheet, number, hidden: isOff(sheet.doc.root, 'show'), layoutName: layout?.name, layoutPart,
        notes: notesPart ? readNotes(pkg, notesPart) : undefined,
    };
}

function slideSizeOf(root: XmlElement): { cx: number; cy: number } {
    const el = firstChild(root, 'sldSz', P_NS);
    const cx = el ? Number(attributeValue(el, 'cx')) : Number.NaN;
    const cy = el ? Number(attributeValue(el, 'cy')) : Number.NaN;
    return cx > 0 && cy > 0 ? { cx, cy } : { ...DEFAULT_SLIDE_SIZE };
}

/** Read the presentation; throws OfficeFileError for a package that is no presentation this module reads. */
export function openPptx(pkg: OoxmlPackage): PptxModel {
    if (pkg.format.family !== 'presentation') throw new OfficeFileError('unsupported_format', 'This file is not a PowerPoint presentation.', pkg.format.format);
    if (pkg.format.strict) throw new OfficeFileError('unsupported_format', 'This presentation is saved in the Strict Open XML format, which cannot be changed here. Save it as a normal PowerPoint presentation (.pptx) and try again.', 'strict');
    const main = pkg.format.mainPart;
    const root = pkg.readXml(main).root;
    const rels = new Map(pkg.relationships(main).filter((r) => !r.external && r.partName).map((r) => [r.id, r]));
    const list = firstChild(root, 'sldIdLst', P_NS);
    const cache: PartCache = { layouts: new Map(), masters: new Map() };
    const slides: PptxSlide[] = [];
    for (const sldId of list ? childElements(list, 'sldId', P_NS) : []) {
        const rel = rels.get(getAttributeNS(sldId, R_NS, 'id')?.value ?? '');
        const part = rel?.partName ? pkg.resolvePart(rel.partName) : undefined;
        if (part) slides.push(readSlide(pkg, cache, part, slides.length + 1));
    }
    return { pkg, slides, notesMasterPart: relTarget(pkg, main, PPTX_REL.notesMaster), slideSize: slideSizeOf(root), ...cache };
}

/** The layout and master below a slide (either may be missing in a damaged deck). */
export function partsBelow(model: PptxModel, slide: PptxSlide): { layout: PptxLayout | undefined; master: PptxMaster | undefined } {
    const layout = slide.layoutPart ? model.layouts.get(slide.layoutPart) : undefined;
    const master = layout?.masterPart ? model.masters.get(layout.masterPart) : undefined;
    return { layout, master };
}

/** The text of a shape: its paragraphs joined by line breaks. */
export function shapeText(shape: PptxShape): string {
    return shape.paragraphs.map((p) => p.text).join('\n');
}
