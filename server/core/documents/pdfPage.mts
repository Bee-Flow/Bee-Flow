/**
 * The text of a PDF as a page: paragraphs instead of the lines they were
 * printed on, headings where the type is larger, lists where the lines have
 * bullets, and without the page numbers and the running headers and footers.
 *
 * A PDF holds no paragraphs, only pieces of text at places on a page, so this
 * reads them off the layout and stays careful: what does not look like running
 * text (columns, a table) keeps its lines.
 *
 *   readPdf(buffer, only?)   the lines of every page (or only of the pages named, 1-based), with their place and size
 *   pdfHtml(pages)      those as HTML
 */

/** `cells`: on a line with columns, the text of each column (pieces a wide gap apart). */
export interface PdfLine { text: string; x: number; endX: number; y: number; size: number; columns: boolean; bullet?: boolean; cells?: string[] }
export interface PdfPage { height: number; lines: PdfLine[] }

interface TextItem { str?: string; width: number; transform: number[]; hasEOL?: boolean }
interface PdfjsPage { view: number[]; getTextContent(): Promise<{ items: TextItem[] }>; cleanup(): void }
interface PdfjsDoc { numPages: number; getPage(n: number): Promise<PdfjsPage> }
interface Pdfjs { getDocument(src: { data: Uint8Array; isEvalSupported?: boolean; useSystemFonts?: boolean; verbosity?: number }): { promise: Promise<PdfjsDoc>; destroy(): Promise<void> } }

// A specifier in a `string` const: TypeScript leaves it unresolved (see pdfFormFields.mts).
const PDFJS: string = 'pdfjs-dist/legacy/build/pdf.mjs';

/** The line a piece of text continues, given its place; null when it starts a new one. */
function continued(line: PdfLine | null, x: number, y: number, size: number): PdfLine | null {
    if (!line || Math.abs(line.y - y) > Math.max(line.size, size) * 0.4) return null;
    return x >= line.endX - size ? line : null;
}

const BULLET_MARK = /^[•◦▪‣●○■·]$/;
interface Mark { x: number; y: number; size: number }

/** A bullet drawn apart from its text (often after all of it) belongs to the line it stands before. */
function markBullets(lines: PdfLine[], marks: Mark[]): void {
    const byRow = new Map<number, PdfLine[]>();
    const row = (y: number) => Math.round(y / 2);
    for (const line of lines) byRow.set(row(line.y), [...(byRow.get(row(line.y)) || []), line]);
    for (const mark of marks) {
        const near = [-1, 0, 1].flatMap((d) => byRow.get(row(mark.y) + d) || []);
        const line = near.find((l) => l.x > mark.x && l.x - mark.x < l.size * 4 && Math.abs(l.y - mark.y) < l.size * 0.4);
        if (line) line.bullet = true;
    }
}

/** Pieces of text in reading order as lines. */
export function linesOf(items: TextItem[]): PdfLine[] {
    const lines: PdfLine[] = [];
    const marks: Mark[] = [];
    let line: PdfLine | null = null;
    for (const item of items) {
        const text = item.str || '';
        if (!text.trim()) continue;
        const [x, y] = [item.transform[4], item.transform[5]];
        const size = Math.hypot(item.transform[2], item.transform[3]);
        if (BULLET_MARK.test(text.trim())) { marks.push({ x, y, size }); continue; }
        line = continued(line, x, y, size);
        if (!line) {
            line = { text, x, y, size, endX: x + item.width, columns: false };
            lines.push(line);
            continue;
        }
        const gap = x - line.endX;
        const cells = line.cells ?? [line.text];
        if (gap > size * 2) {
            line.columns = true;
            cells.push(text);
        } else cells[cells.length - 1] += (gap > size * 0.15 ? ' ' : '') + text;
        line.cells = cells;
        line.text += (gap > size * 0.15 && !line.text.endsWith(' ') && !text.startsWith(' ') ? ' ' : '') + text;
        line.endX = x + item.width;
        line.size = Math.max(line.size, size);
    }
    markBullets(lines, marks);
    const squash = (t: string) => t.split(/\s+/).filter(Boolean).join(' ');
    return lines.map(({ cells, ...l }) => {
        const out: PdfLine = { ...l, text: squash(l.text) };
        if (l.columns && cells) out.cells = cells.map(squash).filter(Boolean);
        return out;
    }).filter((l) => l.text);
}

/** A line as text with its columns apart (a tab between them), so a fact check can tell the cells of a table. */
export const cellText = (line: Pick<PdfLine, 'text' | 'cells'>): string => (line.cells && line.cells.length > 1 ? line.cells.join('\t') : line.text);

/** The lines of every page, or of the pages in `only` (1-based, in that order; one that does not exist is left out). A file pdf.js cannot open throws. */
export async function readPdf(buffer: Uint8Array, only?: readonly number[]): Promise<PdfPage[]> {
    const pdfjs = await import(PDFJS) as Pdfjs;
    const task = pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true, verbosity: 0 });
    try {
        const doc = await task.promise;
        const pages: PdfPage[] = [];
        const wanted = only ? only.filter((n) => Number.isInteger(n) && n >= 1 && n <= doc.numPages) : Array.from({ length: doc.numPages }, (_, k) => k + 1);
        for (const n of wanted) {
            const page = await doc.getPage(n);
            const { items } = await page.getTextContent();
            pages.push({ height: page.view[3] - page.view[1], lines: linesOf(items) });
            page.cleanup();
        }
        return pages;
    } finally {
        await task.destroy();
    }
}

const PAGE_NUMBER = /^(?:page|pagina|pag\.?|p\.)?\s*\d{1,4}(?:\s*(?:\/|of|van)\s*\d{1,4})?$/i;
const numberless = (text: string) => text.replace(/\d+/g, '#');
/** The lines at the top and the bottom of a page where a running header or footer can stand. */
const EDGE = 2;
const atEdge = (index: number, count: number) => index < EDGE || index >= count - EDGE;

/** The texts that stand at the edge of most pages: running headers and footers. */
function runningTexts(pages: PdfPage[]): Set<string> {
    const seen = new Map<string, number>();
    for (const page of pages) {
        const here = new Set(page.lines.filter((_, i) => atEdge(i, page.lines.length)).map((l) => numberless(l.text)));
        for (const text of here) seen.set(text, (seen.get(text) || 0) + 1);
    }
    return new Set([...seen].filter(([, n]) => n >= 3 && n >= pages.length * 0.6).map(([text]) => text));
}

/** The lines without page numbers and what runs along the edge of every page. */
function withoutFurniture(pages: PdfPage[]): PdfLine[][] {
    const running = runningTexts(pages);
    const body = bodySize(pages.map((p) => p.lines));
    return pages.map(({ lines }) => lines.filter((line, i) => {
        const last = i === lines.length - 1;
        if ((i === 0 || last) && lines.length > 1 && PAGE_NUMBER.test(line.text)) return false;
        // A heading can come back on every page too ("Chapter 1", "Chapter 2"): what is set large stays.
        return !(atEdge(i, lines.length) && running.has(numberless(line.text)) && round(line.size) < body * HEADING);
    }));
}

/** How much larger than the body type a heading is set. */
const HEADING = 1.15;
const HEADING_MAX = 160;
const round = (size: number) => Math.round(size * 2) / 2;

/** The size most of the text is set in. */
function bodySize(pages: PdfLine[][]): number {
    const letters = new Map<number, number>();
    for (const line of pages.flat()) letters.set(round(line.size), (letters.get(round(line.size)) || 0) + line.text.length);
    return [...letters].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
}

/** The usual distance between two lines of running text. */
function linePitch(pages: PdfLine[][], body: number): number {
    const gaps = pages.flatMap((lines) => lines.slice(1).map((l, i) => ({ gap: lines[i].y - l.y, ok: round(l.size) === body && round(lines[i].size) === body })))
        .filter((g) => g.ok && g.gap > body * 0.8 && g.gap < body * 2.5).map((g) => g.gap).sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)] || body * 1.2;
}

type Kind = 'p' | 'li' | 'rows' | 'h1' | 'h2' | 'h3';
interface Block { kind: Kind; lines: PdfLine[] }

const BULLET = /^[•◦▪‣●○■·–-]\s+/;
const NUMBERED = /^(?:\d{1,3}|[a-z])[.)]\s+/i;
const SENTENCE_END = /[.!?:;]["'”’)\]]?$/;

interface Type { body: number; pitch: number; right: number; width: number; sizes: number[] }

function kindOf(line: PdfLine, type: Type): Kind {
    const level = line.text.length <= HEADING_MAX && !line.columns ? type.sizes.indexOf(round(line.size)) : -1;
    if (level >= 0) return (['h1', 'h2', 'h3'] as const)[Math.min(level, 2)];
    if (line.columns) return 'rows';
    return line.bullet || BULLET.test(line.text) ? 'li' : 'p';
}

/** A line that ended early ends its paragraph: only the rest of its sentence goes on. */
const endsHere = (prev: PdfLine, next: PdfLine, type: Type) => prev.endX < type.right - type.width * 0.2
    && (SENTENCE_END.test(prev.text) || !/^\p{Ll}/u.test(next.text));

/** Whether `line` goes on with the paragraph, the list item or the heading above it. */
function joins(block: Block, line: PdfLine, kind: Kind, type: Type): boolean {
    const prev = block.lines[block.lines.length - 1];
    const gap = prev.y - line.y;
    const near = gap > 0 && gap <= Math.max(type.pitch, line.size * 1.2) * 1.3;
    if (!near) return false;
    if (kind === 'rows' || block.kind === 'rows') return kind === block.kind;
    if (block.kind.startsWith('h') || kind.startsWith('h')) return kind === block.kind;
    if (kind === 'li' || NUMBERED.test(line.text)) return false;
    // Under a bullet, what stands at its text (or further in) is the rest of the item.
    if (block.kind === 'li') return block.lines[0].bullet ? line.x >= block.lines[0].x - 1 : line.x > block.lines[0].x + 1;
    if (endsHere(prev, line, type)) return false;
    // A line set in from the one above starts a paragraph; under a number it is the rest of the item.
    return line.x <= prev.x + type.body * 0.9 || (block.lines.length === 1 && NUMBERED.test(prev.text));
}

/** A paragraph that runs on from one page to the next: the first ends mid-sentence, the next begins in lower case. */
const runsOn = (above: Block | undefined, next: Block) => above?.kind === 'p' && next.kind === 'p'
    && !SENTENCE_END.test(above.lines[above.lines.length - 1].text) && /^\p{Ll}/u.test(next.lines[0].text);

function blocksOf(pages: PdfLine[][], type: Type): Block[] {
    const blocks: Block[] = [];
    for (const lines of pages) {
        const here: Block[] = [];
        for (const line of lines) {
            const kind = kindOf(line, type);
            const last = here[here.length - 1];
            if (last && joins(last, line, kind, type)) last.lines.push(line);
            else here.push({ kind, lines: [line] });
        }
        if (here.length && runsOn(blocks[blocks.length - 1], here[0])) blocks[blocks.length - 1].lines.push(...here.shift()!.lines);
        blocks.push(...here);
    }
    return blocks;
}

/** Lines as one text; a word cut at the end of a line is whole again ("inter-" + "national", not "in- en uitvoer"). */
function joinLines(lines: PdfLine[]): string {
    return lines.map((l) => l.text).reduce((text, next) => {
        const cut = /\p{Ll}{2,}[-­]$/u.test(text) && /^\p{Ll}/u.test(next) && !/^(?:en|of|and|or|und|oder|et)\b/.test(next);
        return cut ? text.slice(0, -1) + next : `${text} ${next}`;
    });
}

const escapeHtml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function htmlOf(block: Block): string {
    if (block.kind === 'rows') return `<p>${block.lines.map((l) => escapeHtml(l.text)).join('<br>')}</p>`;
    const text = joinLines(block.lines);
    if (block.kind === 'li') return `<li><p>${escapeHtml(text.replace(BULLET, ''))}</p></li>`;
    return `<${block.kind}>${escapeHtml(text)}</${block.kind}>`;
}

/** The middle one of the right-hand edges: where a full line ends. */
function rightEdge(lines: PdfLine[]): number {
    const ends = lines.map((l) => l.endX).sort((a, b) => a - b);
    return ends[Math.floor(ends.length * 0.9)] || 0;
}

export function pdfHtml(pages: PdfPage[]): string {
    const text = withoutFurniture(pages);
    const body = bodySize(text);
    const running = text.flat().filter((l) => round(l.size) === body && !l.columns);
    const left = running.reduce((min, l) => Math.min(min, l.x), Infinity);
    const right = rightEdge(running);
    const sizes = [...new Set(text.flat().map((l) => round(l.size)))].filter((s) => s >= body * HEADING).sort((a, b) => b - a);
    const type: Type = { body, pitch: linePitch(text, body), right, width: Math.max(0, right - left), sizes };
    let html = '';
    let inList = false;
    for (const block of blocksOf(text, type)) {
        const item = block.kind === 'li';
        if (item !== inList) html += item ? '<ul>' : '</ul>';
        inList = item;
        html += htmlOf(block);
    }
    return inList ? `${html}</ul>` : html;
}
