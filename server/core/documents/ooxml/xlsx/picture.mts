/**
 * insert_picture { sheet, anchor: "E2", image, width?, height? }: a picture whose top-left
 * corner sits on a cell and that keeps its size when rows and columns change
 * (<xdr:oneCellAnchor>). The sheet's drawing part gets the picture; a sheet without one gets
 * a new xl/drawings/drawingN.xml, a sheet → drawing relationship and a <drawing r:id> in its
 * schema place. The picture is stored once per workbook (by sha256, against the package and
 * the rest of this edit) under xl/media/, with one relationship per drawing that shows it.
 *
 * The image arrives as plain data (../pptx/media.mts ImageData), prepared by the tool layer.
 * Sizes are screen pixels at 100 % (9525 EMU each); without a width the picture keeps its own
 * size up to 480 pixels wide, and without a height its proportions.
 */
import { cellName, parseCell } from './cellRef.mts';
import { XlsxArgError, type OpOutcome, type XlsxEditContext } from './editContext.mts';
import { imageOf, type ImageData } from '../pptx/media.mts';
import { freshRelationshipId } from '../rels.mts';
import { prefixOf } from './sheetFacts.mts';
import { sheetHead } from './sheetHead.mts';
import { parseSheetRef, sheetRef } from './sheetRef.mts';
import { REL_TYPE_BASE, relTypeIs, OFFICE_REL_NS } from './workbook.mts';
import { insertInOrder, WORKSHEET_ORDER } from './xmlOrder.mts';
import { attributeValue, descendants, escapeAttribute, insertChild } from '../xmlSpans.mts';

const EMU_PER_PX = 9525;
const DEFAULT_MAX_WIDTH = 480;
const MAX_PX = 8000;
const DRAWING_TYPE = 'application/vnd.openxmlformats-officedocument.drawing+xml';
const XDR_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const EXTENSION: Readonly<Record<ImageData['contentType'], string>> = { 'image/png': 'png', 'image/jpeg': 'jpeg' };

function px(value: unknown, what: string): number | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_PX) throw new XlsxArgError(`"${what}" must be a number of pixels above 0 and at most ${MAX_PX}.`);
    return value;
}

function sizeOf(image: ImageData, args: Record<string, unknown>): { w: number; h: number } {
    const width = px(args.width, 'width');
    const height = px(args.height, 'height');
    const ratio = image.heightPx / image.widthPx;
    if (width && height) return { w: width, h: height };
    if (width) return { w: width, h: width * ratio };
    if (height) return { w: height / ratio, h: height };
    const w = Math.min(image.widthPx, DEFAULT_MAX_WIDTH);
    return { w, h: w * ratio };
}

function freeName(ctx: XlsxEditContext, stem: string, ext: string): string {
    for (let n = 1; ; n += 1) {
        const name = `${stem}${n}.${ext}`;
        if (!ctx.draft.hasPart(name)) return name;
    }
}

/** The media part of the image: one already in the package or this edit, else a new one. */
function mediaPart(ctx: XlsxEditContext, image: ImageData): { part: string; added: boolean } {
    const known = ctx.media.get(image.sha256) ?? ctx.pictures.get(image.sha256);
    if (known && ctx.draft.hasPart(known)) return { part: known, added: false };
    const part = freeName(ctx, 'xl/media/image', EXTENSION[image.contentType]);
    ctx.pictures.set(image.sha256, part);
    return { part, added: true };
}

function anchorXml(id: number, relId: string, image: ImageData, at: { row: number; col: number }, size: { w: number; h: number }): string {
    const cx = Math.round(size.w * EMU_PER_PX);
    const cy = Math.round(size.h * EMU_PER_PX);
    const name = escapeAttribute(image.name ?? `Picture ${id}`);
    return `<xdr:oneCellAnchor xmlns:xdr="${XDR_NS}" xmlns:a="${A_NS}" xmlns:r="${OFFICE_REL_NS}">`
        + `<xdr:from><xdr:col>${at.col - 1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${at.row - 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>`
        + `<xdr:ext cx="${cx}" cy="${cy}"/>`
        + `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="Picture ${id}" descr="${name}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>`
        + `<xdr:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
        + `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`
        + '<xdr:clientData/></xdr:oneCellAnchor>';
}

/** The relationship id from `drawing` to the media part, adding the part or the relationship when needed. */
function imageRelId(ctx: XlsxEditContext, drawing: string, image: ImageData): string {
    const media = mediaPart(ctx, image);
    if (media.added) return ctx.draft.addPart(media.part, image.bytes, { contentType: image.contentType, relationship: { source: drawing, type: `${REL_TYPE_BASE}image` } }) as string;
    const rel = ctx.draft.relationships(drawing).find((r) => !r.external && r.partName === media.part);
    return rel ? rel.id : ctx.draft.addRelationship(drawing, `${REL_TYPE_BASE}image`, media.part);
}

function readAnchor(args: Record<string, unknown>): { sheet: unknown; row: number; col: number } {
    const ref = parseSheetRef(args.anchor);
    const cell = ref?.range && ref.range.top === ref.range.bottom && ref.range.left === ref.range.right ? { row: ref.range.top, col: ref.range.left } : null;
    if (!cell && typeof args.anchor === 'string' && parseCell(args.anchor)) return { sheet: args.sheet, ...(parseCell(args.anchor) as { row: number; col: number }) };
    if (!cell) throw new XlsxArgError('insert_picture needs "anchor": the cell the picture\'s top-left corner sits on, such as "E2".');
    return { sheet: ref?.sheet ?? args.sheet, ...cell };
}

export function insertPicture(ctx: XlsxEditContext, args: Record<string, unknown>): OpOutcome {
    const anchor = readAnchor(args);
    const entry = ctx.sheet(anchor.sheet);
    const image = imageOf(args.image);
    if ('error' in image) throw new XlsxArgError(image.error.charAt(0).toUpperCase() + image.error.slice(1));
    const size = sizeOf(image, args);
    const existing = ctx.draft.relationships(entry.part).find((r) => !r.external && r.partName && relTypeIs(r.type, 'drawing') && ctx.draft.hasPart(r.partName));
    let drawing: string;
    let relId: string;
    let id = 2;
    if (existing?.partName) {
        drawing = existing.partName;
        const doc = ctx.draft.xml(drawing);
        id = Math.max(1, ...[...descendants(doc.root, 'cNvPr')].map((el) => Number(attributeValue(el, 'id') ?? 0) || 0)) + 1;
        relId = imageRelId(ctx, drawing, image);
        const fresh = ctx.draft.xml(drawing);
        ctx.draft.splice(drawing, [insertChild(fresh.source, fresh.root, anchorXml(id, relId, image, anchor, size), 'end')]);
    } else {
        drawing = freeName(ctx, 'xl/drawings/drawing', 'xml');
        relId = freshRelationshipId([]);
        const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="${XDR_NS}" xmlns:a="${A_NS}">${anchorXml(id, relId, image, anchor, size)}</xdr:wsDr>`;
        const sheetRel = ctx.draft.addPart(drawing, xml, { contentType: DRAWING_TYPE, relationship: { source: entry.part, type: `${REL_TYPE_BASE}drawing` } }) as string;
        const got = imageRelId(ctx, drawing, image);
        if (got !== relId) throw new Error(`insert_picture: the new drawing's first relationship is ${got}, not ${relId}`);
        const head = sheetHead(ctx.draft.text(entry.part), entry.part);
        const scan = head.asScan();
        ctx.draft.splice(entry.part, head.toFull([insertInOrder(scan.source, scan.root, 'drawing', `<${prefixOf(scan)}drawing xmlns:r="${OFFICE_REL_NS}" r:id="${sheetRel}"/>`, WORKSHEET_ORDER)]));
    }
    const where = cellName(anchor.row, anchor.col);
    const ref = sheetRef(entry.name, { top: anchor.row, left: anchor.col, bottom: anchor.row, right: anchor.col });
    const shown = `${Math.round(size.w)}×${Math.round(size.h)} px`;
    return { summary: `Put the picture ${image.name ?? ''} on "${entry.name}" at ${where} (${shown}).`.split('  ').join(' '), refs: [ref], show: 'sheet', after: [`${ref} picture ${image.name ?? ''} ${shown}`.split('  ').join(' ')] };
}
