/**
 * The raster pictures a PDF page draws: where each sits and its pixels. Runs where pdf.js runs
 * (a document parse worker); takes a pdf.js page and its operator list, keeps nothing.
 *
 *   placementsOf(ops, OPS, toViewport, pageW, pageH)
 *       every picture drawn, in drawing order: the operator list is walked with the current
 *       transformation (save / restore / transform / form XObjects); a picture fills the unit
 *       square of the transformation it is drawn with, so its box on the page is that square's
 *       corners on the displayed page, as fractions from the top left.
 *   pathOpsOf(ops, OPS)          how many vector paths the page draws (outlined text is many)
 *   fillColoursOf(ops, OPS)      fill colours in use, weighted by the glyphs and shapes drawn with each
 *   rgbaOf(image)                a decoded pdf.js image object as RGBA (1-bit grey, RGB, RGBA)
 *   pixelsOf(page, placement)    the RGBA of one placement, or null when pdf.js holds no bitmap for it;
 *                                waits for the object (pdf.js sends picture data after the operator list)
 */
import type { Box } from './pagePictures/textBoxes.mts';

/** The operator numbers this module reads (pdf.js `OPS`). */
export interface OpsTable {
    save: number; restore: number; transform: number;
    paintFormXObjectBegin: number; paintFormXObjectEnd: number;
    paintImageXObject: number; paintInlineImageXObject: number; paintImageMaskXObject: number;
    paintImageXObjectRepeat: number;
    constructPath: number; setFillRGBColor: number; showText: number; fill: number; eoFill: number;
}

export interface OperatorList { fnArray: number[]; argsArray: unknown[] }

export interface ImagePlacement {
    /** The pdf.js object id (null for an inline image, whose data is in `inline`). */
    id: string | null;
    inline?: PdfImageObject;
    box: Box;
    /** Share of the page the box covers (0..1). */
    area: number;
    widthPx: number;
    heightPx: number;
    /** A stencil: one colour through a 1-bit mask, not a picture of its own. */
    stencil: boolean;
}

export interface PdfImageObject { width?: number; height?: number; kind?: number; data?: Uint8Array | Uint8ClampedArray | null }

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** m ∘ n: apply n first, then m (what a `cm` operator does to the current transformation). */
function compose(m: Matrix, n: readonly number[]): Matrix {
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = n;
    return [
        m[0] * a + m[2] * b, m[1] * a + m[3] * b,
        m[0] * c + m[2] * d, m[1] * c + m[3] * d,
        m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5],
    ];
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);

function unitSquareBox(m: Matrix, toViewport: (x: number, y: number) => [number, number], pageW: number, pageH: number): Box {
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const [px, py] = toViewport(m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]);
        x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py);
    }
    return [clamp01(x0 / pageW), clamp01(y0 / pageH), clamp01(x1 / pageW), clamp01(y1 / pageH)];
}

function placement(m: Matrix, id: string | null, image: PdfImageObject | null, stencil: boolean, geo: Geometry): ImagePlacement {
    const box = unitSquareBox(m, geo.toViewport, geo.pageW, geo.pageH);
    const out: ImagePlacement = {
        id, box, area: Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]),
        widthPx: Number(image?.width) || 0, heightPx: Number(image?.height) || 0, stencil,
    };
    if (!id && image) out.inline = image;
    return out;
}

interface Geometry { toViewport: (x: number, y: number) => [number, number]; pageW: number; pageH: number }

/** The transformation state of the walk: the current matrix and the saved ones. */
interface Walk { ctm: Matrix; stack: Matrix[] }

/** Apply one state operator; false when it is not one. */
function stateStep(walk: Walk, fn: number, args: unknown[], OPS: OpsTable): boolean {
    if (fn === OPS.save) walk.stack.push(walk.ctm);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) walk.ctm = walk.stack.pop() ?? walk.ctm;
    else if (fn === OPS.transform) walk.ctm = compose(walk.ctm, args as number[]);
    else if (fn === OPS.paintFormXObjectBegin) {
        walk.stack.push(walk.ctm);
        if (Array.isArray(args[0])) walk.ctm = compose(walk.ctm, args[0] as number[]);
    } else return false;
    return true;
}

/** The picture one paint operator draws, or null. */
function paintStep(walk: Walk, fn: number, args: unknown[], OPS: OpsTable, geo: Geometry): ImagePlacement | null {
    if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
        const id = typeof args[0] === 'string' ? args[0] : null;
        return id ? placement(walk.ctm, id, { width: Number(args[1]) || 0, height: Number(args[2]) || 0 }, false, geo) : null;
    }
    if (fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
        return placement(walk.ctm, null, (args[0] ?? null) as PdfImageObject | null, fn === OPS.paintImageMaskXObject, geo);
    }
    return null;
}

/** Every picture the page draws, with its box. */
export function placementsOf(ops: OperatorList, OPS: OpsTable, toViewport: Geometry['toViewport'], pageW: number, pageH: number): ImagePlacement[] {
    const geo: Geometry = { toViewport, pageW, pageH };
    const out: ImagePlacement[] = [];
    const walk: Walk = { ctm: IDENTITY, stack: [] };
    ops.fnArray.forEach((fn, i) => {
        const args = (ops.argsArray[i] ?? []) as unknown[];
        if (stateStep(walk, fn, args, OPS)) return;
        const painted = paintStep(walk, fn, args, OPS, geo);
        if (painted) out.push(painted);
    });
    return out;
}

/** How many vector paths the page draws. */
export function pathOpsOf(ops: OperatorList, OPS: OpsTable): number {
    return ops.fnArray.reduce((n, fn) => (fn === OPS.constructPath ? n + 1 : n), 0);
}

/** Fill colours with how much each was used: glyph runs count their characters, a shape counts 1. */
export function fillColoursOf(ops: OperatorList, OPS: OpsTable): { text: Map<string, number>; shapes: Map<string, number> } {
    const text = new Map<string, number>();
    const shapes = new Map<string, number>();
    let current = '#000000';
    const stack: string[] = [];
    ops.fnArray.forEach((fn, i) => {
        const args = (ops.argsArray[i] ?? []) as unknown[];
        if (fn === OPS.save) stack.push(current);
        else if (fn === OPS.restore) current = stack.pop() ?? current;
        else if (fn === OPS.setFillRGBColor && typeof args[0] === 'string') current = args[0].toUpperCase();
        else if (fn === OPS.showText) {
            const glyphs = Array.isArray(args[0]) ? (args[0] as unknown[]).filter((g) => g && typeof g === 'object').length : 0;
            text.set(current, (text.get(current) ?? 0) + glyphs);
        } else if (fn === OPS.fill || fn === OPS.eoFill || fn === OPS.constructPath) {
            shapes.set(current, (shapes.get(current) ?? 0) + 1);
        }
    });
    return { text, shapes };
}

type Rgba = { width: number; height: number; rgba: Uint8ClampedArray };

function fromRgba(data: Uint8Array | Uint8ClampedArray, width: number, height: number): Rgba | null {
    if (data.length < width * height * 4) return null;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.set(data.subarray(0, width * height * 4));
    return { width, height, rgba };
}

function fromRgb(data: Uint8Array | Uint8ClampedArray, width: number, height: number): Rgba | null {
    if (data.length < width * height * 3) return null;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let p = 0, q = 0; p < width * height; p += 1, q += 3) {
        rgba[p * 4] = data[q] ?? 0; rgba[p * 4 + 1] = data[q + 1] ?? 0; rgba[p * 4 + 2] = data[q + 2] ?? 0; rgba[p * 4 + 3] = 255;
    }
    return { width, height, rgba };
}

/** 1-bit grey, rows packed to whole bytes, 1 = white. */
function fromBits(data: Uint8Array | Uint8ClampedArray, width: number, height: number): Rgba | null {
    const rowBytes = Math.ceil(width / 8);
    if (data.length < rowBytes * height) return null;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const v = (((data[y * rowBytes + (x >> 3)] ?? 0) >> (7 - (x & 7))) & 1) * 255;
            const p = (y * width + x) * 4;
            rgba[p] = v; rgba[p + 1] = v; rgba[p + 2] = v; rgba[p + 3] = 255;
        }
    }
    return { width, height, rgba };
}

const BY_KIND: Readonly<Record<number, (d: Uint8Array | Uint8ClampedArray, w: number, h: number) => Rgba | null>> = { 1: fromBits, 2: fromRgb, 3: fromRgba };

/** pdf.js ImageKind: 1 = 1-bit grey (packed rows, 1 = white), 2 = RGB, 3 = RGBA. */
export function rgbaOf(image: PdfImageObject | null | undefined): Rgba | null {
    const width = Number(image?.width) || 0;
    const height = Number(image?.height) || 0;
    const convert = BY_KIND[Number(image?.kind)];
    if (!width || !height || !image?.data || !convert) return null;
    return convert(image.data, width, height);
}

interface ObjectStore { has(id: string): boolean; get(id: string, callback?: (value: unknown) => void): unknown }
interface PdfPageObjects { objs: ObjectStore; commonObjs: ObjectStore }

/** How long to wait for pdf.js to deliver a picture's data. */
const OBJECT_WAIT_MS = 5000;

/** The decoded image object pdf.js holds for an id (after getOperatorList), or null. */
export function imageObjectOf(page: PdfPageObjects, id: string): Promise<PdfImageObject | null> {
    const store = id.startsWith('g_') ? page.commonObjs : page.objs;
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), OBJECT_WAIT_MS);
        const done = (value: unknown) => { clearTimeout(timer); resolve(value && typeof value === 'object' ? value as PdfImageObject : null); };
        try {
            if (store.has(id)) done(store.get(id));
            else store.get(id, done);
        } catch {
            done(null);
        }
    });
}

/** The RGBA pixels of one placement, or null (a stencil, or no bitmap held). */
export async function pixelsOf(page: PdfPageObjects, p: ImagePlacement): Promise<ReturnType<typeof rgbaOf>> {
    if (p.stencil) return null;
    return rgbaOf(p.id ? await imageObjectOf(page, p.id) : p.inline ?? null);
}
