/**
 * office_inspect view "layout" for a PDF: what a page looks like, as a few lines of facts, for a
 * model that cannot see pictures (or before it asks for one). No text of the document is in it,
 * only sizes, fonts, colours and where the pictures sit. Runs where pdf.js runs (./job.mts).
 *
 *   pages 2 · A4 portrait 595×842 pt
 *   text area: left 50 · right 48 · top 62 · bottom 71 pt (all pages)
 *   fonts: Helvetica 10 ×412 · Helvetica-Bold 14 ×40 · …
 *   text colours: #000000 91% · #1F4E79 9%
 *   fills: #F2F2F2 ×6 · #1F4E79 ×2
 *   pictures: p1 #1 box 7,4,25,8 % 300×100 px · …
 *   p2: little text (12 characters), mostly drawn          (only for pages that stand out)
 */
import { fillColoursOf, pathOpsOf } from '../pdfImages.mts';
import { readPage, textStats, withPdf } from './pdfPages.mts';

/** Pages the layout reads at most (the facts of a long PDF are those of its first pages). */
const MAX_PAGES = 30;
const TOP = 6;

const PAPER: ReadonlyArray<[string, number, number]> = [['A4', 595, 842], ['A3', 842, 1191], ['A5', 420, 595], ['Letter', 612, 792], ['Legal', 612, 1008]];

/** "A4 portrait 595×842 pt" or "960×540 pt landscape". */
export function paperName(w: number, h: number): string {
    const short = Math.min(w, h);
    const long = Math.max(w, h);
    const orient = w > h ? 'landscape' : w < h ? 'portrait' : 'square';
    const hit = PAPER.find(([, a, b]) => Math.abs(a - short) <= 3 && Math.abs(b - long) <= 3);
    return `${hit ? `${hit[0]} ` : ''}${orient} ${Math.round(w)}×${Math.round(h)} pt`;
}

const top = (m: Map<string, number>, n = TOP): Array<[string, number]> => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
const pct = (n: number): string => `${Math.round(n * 100)}`;
const add = (m: Map<string, number>, k: string, n: number): void => { m.set(k, (m.get(k) ?? 0) + n); };

/** A font's own name without the subset prefix ("ABCDEF+Arial-BoldMT" → "Arial-BoldMT"). */
export function fontNameOf(raw: unknown): string {
    const name = typeof raw === 'string' && raw ? raw : 'unknown';
    const plus = name.indexOf('+');
    return plus === 6 ? name.slice(plus + 1) : name;
}

interface Totals {
    sizes: Map<string, number>;
    fonts: Map<string, number>;
    textColours: Map<string, number>;
    fills: Map<string, number>;
    margins: { left: number; right: number; top: number; bottom: number } | null;
    pictures: string[];
    notes: string[];
}

function marginsOf(items: Array<{ s: string; box: number[] }>, w: number, h: number): Totals['margins'] {
    const boxes = items.filter((i) => i.s.trim() && i.box[2]! > i.box[0]!).map((i) => i.box);
    if (!boxes.length) return null;
    return {
        left: Math.min(...boxes.map((b) => b[0]!)) * w,
        right: (1 - Math.max(...boxes.map((b) => b[2]!))) * w,
        top: Math.min(...boxes.map((b) => b[1]!)) * h,
        bottom: (1 - Math.max(...boxes.map((b) => b[3]!))) * h,
    };
}

function mergeMargins(a: Totals['margins'], b: Totals['margins']): Totals['margins'] {
    if (!a || !b) return a ?? b;
    return { left: Math.min(a.left, b.left), right: Math.min(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) };
}

/** The layout facts of a PDF as compact lines. */
export async function pdfLayoutText(bytes: Buffer | Uint8Array): Promise<string> {
    return withPdf(bytes, async (doc, OPS) => {
        const t: Totals = { sizes: new Map(), fonts: new Map(), textColours: new Map(), fills: new Map(), margins: null, pictures: [], notes: [] };
        for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n += 1) {
            const read = await readPage(doc, n, OPS);
            add(t.sizes, paperName(read.width, read.height), 1);
            for (const item of read.items) {
                const chars = item.s.trim().length;
                if (!chars) continue;
                const font = read.pdfPage.commonObjs.has(item.fontName) ? (read.pdfPage.commonObjs.get(item.fontName) as { name?: unknown }).name : item.fontName;
                add(t.fonts, `${fontNameOf(font)} ${Math.round(item.size * 2) / 2}`, chars);
            }
            const colours = fillColoursOf(read.ops, OPS);
            for (const [k, v] of colours.text) add(t.textColours, k, v);
            for (const [k, v] of colours.shapes) add(t.fills, k, v);
            t.margins = mergeMargins(t.margins, marginsOf(read.items, read.width, read.height));
            read.placements.filter((p) => p.area >= 0.002 && !p.stencil).forEach((p, i) => {
                t.pictures.push(`p${n} #${i + 1} box ${pct(p.box[0])},${pct(p.box[1])},${pct(p.box[2] - p.box[0])},${pct(p.box[3] - p.box[1])} % ${p.widthPx}×${p.heightPx} px`);
            });
            const { chars } = textStats(read.items);
            if (chars < 40 && (pathOpsOf(read.ops, OPS) >= 20 || read.placements.some((p) => p.area >= 0.5))) t.notes.push(`p${n}: little text (${chars} characters), mostly drawn or scanned`);
            read.pdfPage.cleanup();
        }
        return linesOf(doc.numPages, t);
    }, { fontExtraProperties: true });
}

function linesOf(pages: number, t: Totals): string {
    const textTotal = [...t.textColours.values()].reduce((a, b) => a + b, 0) || 1;
    const lines = [`pages ${pages} · ${top(t.sizes, 3).map(([k, v]) => (t.sizes.size > 1 ? `${k} ×${v}` : k)).join(' · ')}`];
    if (t.margins) {
        const m = t.margins;
        lines.push(`text area: left ${Math.round(m.left)} · right ${Math.round(m.right)} · top ${Math.round(m.top)} · bottom ${Math.round(m.bottom)} pt (outermost text on any page)`);
    }
    if (t.fonts.size) lines.push(`fonts (name size ×characters): ${top(t.fonts, 8).map(([k, v]) => `${k} ×${v}`).join(' · ')}`);
    if (t.textColours.size) lines.push(`text colours: ${top(t.textColours).map(([k, v]) => `${k} ${pct(v / textTotal)}%`).join(' · ')}`);
    if (t.fills.size) lines.push(`fills (shapes drawn): ${top(t.fills).map(([k, v]) => `${k} ×${v}`).join(' · ')}`);
    if (t.pictures.length) lines.push(`pictures (x,y,w,h % of page): ${t.pictures.slice(0, 8).join(' · ')}${t.pictures.length > 8 ? ` · and ${t.pictures.length - 8} more` : ''}`);
    lines.push(...t.notes.slice(0, 4));
    if (pages > MAX_PAGES) lines.push(`(facts of the first ${MAX_PAGES} pages)`);
    return lines.join('\n');
}
