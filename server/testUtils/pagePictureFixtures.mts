/**
 * PDFs and pictures for the page-picture tests (core/documents/pagePictures/), made with pdfkit
 * and the canvas library at known coordinates, so a test can compute where a value is drawn
 * without asking the code under test.
 *
 *   quotePdf(opts)   an A4 quote: page 1 holds a person's name, an IBAN and an e-mail address at
 *                    known places, plus the plain word "Quotation" beside them; page 2 ordinary
 *                    text. Options add a logo (raster), a signature picture next to a signature
 *                    label, a scanned page (one large noisy picture) and a page of outlined text
 *                    (vector glyphs, no text layer).
 *   logoPng() / signaturePng() / photoPng()   the pictures used, as PNG
 *   stubDetector(values)  a detector that finds exactly these values (plain search)
 *   stubTokeniser(map)    tokens per category, continuing `map`
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const A4 = { w: 595.28, h: 841.89 };
export const FONT_SIZE = 14;

export interface PlacedText { text: string; x: number; y: number; size: number; width: number; category: string }

export interface QuoteFixture {
    bytes: Buffer;
    values: PlacedText[];
    neighbour: PlacedText;
    logoBox?: { x: number; y: number; w: number; h: number };
    signatureBox?: { x: number; y: number; w: number; h: number };
    pages: number;
}

type Canvas = typeof import('@napi-rs/canvas');
const canvas = (): Canvas => nodeRequire('@napi-rs/canvas') as Canvas;

/** A two-colour logo on a transparent background, 240×96. */
export function logoPng(): Buffer {
    const c = canvas().createCanvas(240, 96);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#E8590C';
    ctx.fillRect(8, 8, 80, 80);
    ctx.fillStyle = '#1864AB';
    ctx.beginPath();
    ctx.arc(170, 48, 40, 0, Math.PI * 2);
    ctx.fill();
    return c.toBuffer('image/png');
}

/** Thin dark-blue pen strokes on white, 300×100: what a scanned signature looks like. */
export function signaturePng(): Buffer {
    const c = canvas().createCanvas(300, 100);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 300, 100);
    ctx.strokeStyle = '#0B1F66';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(20, 70);
    ctx.bezierCurveTo(60, 10, 90, 90, 130, 40);
    ctx.bezierCurveTo(160, 10, 190, 80, 230, 50);
    ctx.bezierCurveTo(250, 35, 270, 60, 285, 45);
    ctx.stroke();
    return c.toBuffer('image/png');
}

/** Coloured noise, w×h: many colours, no blank background (a photo, or a scanned page). */
export function photoPng(w = 400, h = 300, seed = 7): Buffer {
    const c = canvas().createCanvas(w, h);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    let s = seed;
    for (let i = 0; i < img.data.length; i += 4) {
        s = (s * 1103515245 + 12345) % 2147483648;
        img.data[i] = s & 255; img.data[i + 1] = (s >> 8) & 255; img.data[i + 2] = (s >> 16) & 255; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c.toBuffer('image/png');
}

export interface QuoteOptions { logo?: boolean; signature?: boolean; scannedPage?: boolean; outlinedPage?: boolean }

interface PdfKitDoc {
    on(e: string, f: (c?: Buffer) => void): void;
    font(n: string): PdfKitDoc;
    fontSize(n: number): PdfKitDoc;
    text(t: string, x: number, y: number, o?: Record<string, unknown>): PdfKitDoc;
    widthOfString(t: string): number;
    image(b: Buffer, x: number, y: number, o?: Record<string, unknown>): PdfKitDoc;
    addPage(o?: Record<string, unknown>): PdfKitDoc;
    path(d: string): PdfKitDoc & { fill(c?: string): PdfKitDoc };
    end(): void;
}

function place(doc: PdfKitDoc, text: string, x: number, y: number, category: string, size = FONT_SIZE): PlacedText {
    doc.font('Helvetica').fontSize(size).text(text, x, y, { lineBreak: false });
    return { text, x, y, size, width: doc.widthOfString(text), category };
}

/** The quote PDF. */
export async function quotePdf(opts: QuoteOptions = {}): Promise<QuoteFixture> {
    const PDFDocument = nodeRequire('pdfkit') as new (o: Record<string, unknown>) => PdfKitDoc;
    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => { if (c) chunks.push(c); });
    const done = new Promise<void>((resolve) => doc.on('end', () => resolve()));
    const neighbour = place(doc, 'Quotation', 330, 100, 'none');
    const values = [
        place(doc, 'Jan Jansen', 72, 100, 'person'),
        place(doc, 'NL91 ABNA 0417 1643 00', 72, 160, 'iban'),
        place(doc, 'jan.jansen@example.com', 72, 220, 'email'),
    ];
    place(doc, 'Item one: design work, two days, at the rate agreed in the offer of last month.', 72, 300, 'none', 11);
    place(doc, 'Item two: printing, five hundred copies, delivered to the office before the end of the week.', 72, 320, 'none', 11);
    const out: QuoteFixture = { bytes: Buffer.alloc(0), values, neighbour, pages: 2 };
    if (opts.logo) {
        doc.image(logoPng(), 420, 30, { width: 120, height: 48 });
        out.logoBox = { x: 420, y: 30, w: 120, h: 48 };
    }
    if (opts.signature) {
        place(doc, 'Handtekening:', 72, 600, 'none', 11);
        doc.image(signaturePng(), 170, 585, { width: 150, height: 50 });
        out.signatureBox = { x: 170, y: 585, w: 150, h: 50 };
    }
    doc.addPage({ size: 'A4', margin: 0 });
    place(doc, 'Terms: payment within thirty days of the invoice date. Prices exclude tax.', 72, 100, 'none', 11);
    place(doc, 'This quotation is valid for one month from the date above.', 72, 120, 'none', 11);
    if (opts.scannedPage) {
        doc.addPage({ size: 'A4', margin: 0 });
        doc.image(photoPng(600, 840, 3), 0, 0, { width: A4.w, height: A4.h });
        out.pages += 1;
    }
    if (opts.outlinedPage) {
        doc.addPage({ size: 'A4', margin: 0 });
        for (let i = 0; i < 30; i += 1) {
            const x = 72 + (i % 15) * 22;
            const y = 100 + Math.floor(i / 15) * 30;
            doc.path(`M ${x} ${y} L ${x + 8} ${y - 14} L ${x + 16} ${y} L ${x + 12} ${y} L ${x + 8} ${y - 8} L ${x + 4} ${y} Z`).fill('#000000');
        }
        out.pages += 1;
    }
    doc.end();
    await done;
    out.bytes = Buffer.concat(chunks);
    return out;
}

export interface StubEntity { start: number; end: number; text: string; label: string; category: string }

/** A detector that finds exactly these values in a text, each as its own entity. */
export function stubDetector(values: ReadonlyArray<{ text: string; category: string }>) {
    return async (text: string): Promise<{ ok: true; entities: StubEntity[] }> => {
        const entities: StubEntity[] = [];
        for (const v of values) {
            let at = text.indexOf(v.text);
            while (at >= 0) {
                entities.push({ start: at, end: at + v.text.length, text: v.text, label: v.category, category: v.category });
                at = text.indexOf(v.text, at + 1);
            }
        }
        return { ok: true, entities };
    };
}

/** Tokens "[<category>_<n>]" continuing `map` (token → value); the map is extended. */
export function stubTokeniser(map: Record<string, string>) {
    return (_text: string, entities: ReadonlyArray<{ text?: string; category?: string }>): Record<string, string> => {
        const fresh: Record<string, string> = {};
        for (const e of entities) {
            const value = e.text ?? '';
            if (Object.values(map).includes(value)) continue;
            const cat = e.category ?? 'value';
            const n = Object.keys(map).filter((k) => k.startsWith(`[${cat}_`)).length + 1;
            const token = `[${cat}_${n}]`;
            map[token] = value;
            fresh[token] = value;
        }
        return fresh;
    };
}
