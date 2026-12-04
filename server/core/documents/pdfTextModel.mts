/**
 * What ./pdfText.mts (replace_text on a PDF) works with: a page as the page model reads it with `detail` (its text
 * operators with their glyphs, font and text state; ./pdfRedaction/pageModel.js), a found run and the plan for it, and
 * the refusal every part of it throws.
 */
import { createRequire } from 'node:module';
import { PdfPageError } from './pdfPages.mts';

const nodeRequire = createRequire(import.meta.url);
type PdfLib = typeof import('pdf-lib');
export const lib = (): PdfLib => nodeRequire('pdf-lib') as PdfLib;
export type PDFDict = import('pdf-lib').PDFDict;
export type PDFFont = import('pdf-lib').PDFFont;

export interface FontInfo { baseFont: string; embedded: boolean; simple: boolean; type3: boolean; vertical: boolean; flags: number; weight: number; italicAngle: number; measured: boolean }
export interface PdfFont { info: FontInfo | null; glyph(code: number): { text: string; width: number } }
export interface Glyph { text: string; x: number; adv: number; code: number; bytes: Buffer }
export type Item = Glyph | { kern: number };
export interface Detail {
    op: string; operands: unknown[]; items: Item[]; matrix: number[]; lo: number; hi: number; font: PdfFont;
    fontName: string | null; fontKey: string | null; size: number; th: number; tc: number; tw: number; render: number;
}
export interface PageObject { kind: 'text' | 'path' | 'image'; start: number; end: number; bbox: number[]; text?: string; form: string | null; clip?: boolean; detail?: Detail }
export interface PageModel { objects: PageObject[]; malformed: number; contentBytes: Buffer; resources: PDFDict | null; box: number[] }
export interface Operation { op: string; operands: unknown[]; start: number; end: number }

export const pageModel = (): { analyzePage(context: unknown, node: unknown, cache: Map<string, unknown>, opts: { detail: boolean }): PageModel } => nodeRequire('./pdfRedaction/pageModel.js');
export const lexer = (): { parseOperations(bytes: Buffer): { ops: Operation[] } } => nodeRequire('./pdfRedaction/contentLexer.js');
export const fonts = (): { streamBytes(obj: unknown): Buffer | null } => nodeRequire('./pdfRedaction/pdfFonts.js');

export const isGlyph = (item: Item): item is Glyph => !('kern' in item);

/** The operation being applied: its number in the whole call. */
export interface At { i: number }

export function fail(at: At, message: string): never {
    throw new PdfPageError(at.i, `Operation ${at.i} (replace_text): ${message}`);
}

/** `find` on a page: the text operator it is in, and where in that operator's text it starts. */
export interface Hit { page: number; model: PageModel; obj: PageObject; at: number }
/** The new text encoded for the operator: in the file's own font (std null) or in a standard font. */
export interface Written { hex: string; width: number; std: PDFFont | null; family: string | null }
/** One run to change: its glyphs (indexes into detail.items), its extent in text space, the new text and the edge kept. */
export interface Plan { hit: Hit; range: [number, number]; x0: number; x1: number; text: string; written: Written; edge: 'left' | 'right' }
export interface PageEdit { page: number; model: PageModel; plans: Plan[] }

export const apply = (m: number[], x: number, y: number): [number, number] => [(m[0] as number) * x + (m[2] as number) * y + (m[4] as number), (m[1] as number) * x + (m[3] as number) * y + (m[5] as number)];

/** The page box of a stretch of an operator's text (text space x from xa to xb, the font's height). */
export function boxOf(d: Detail, xa: number, xb: number): number[] {
    const pts = [apply(d.matrix, xa, d.lo), apply(d.matrix, xb, d.lo), apply(d.matrix, xa, d.hi), apply(d.matrix, xb, d.hi)];
    return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}
