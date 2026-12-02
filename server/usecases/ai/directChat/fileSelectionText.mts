/**
 * Text pieces of a file-panel selection (./fileSelection.mts): the one-line stub a stored user
 * message keeps, and the block for what was selected on the pages of a PDF, which has no ids of its
 * own: a quote (the text the person selected) or an area (a dragged rectangle, fractions of the page).
 *
 * Refs of PDF items, as the stored message keeps them: "page:2/quote:1", "page:1/area:2" (the number
 * is the item's place in the selection, so two quotes on a page stay apart).
 */
import type { DescribedSelection } from '../../../core/documents/preview/selectionSources.mts';

export type PdfItem = string | { page: number; quote: string } | { page: number; area: [number, number, number, number] };

const QUOTE_CLIP = 300;

/** The slide ("s4/7") or page ("page:2/quote:1") a ref is on, or 0. */
export function placeOfRef(ref: string): { kind: 'slide' | 'page'; n: number } | null {
    const page = ref.startsWith('page:');
    if (!page && !ref.startsWith('s')) return null;
    const rest = ref.slice(page ? 5 : 1);
    const slash = rest.indexOf('/');
    const n = Number(rest.slice(0, slash < 0 ? undefined : slash));
    return Number.isInteger(n) && n > 0 ? { kind: page ? 'page' : 'slide', n } : null;
}

function sheetOfRef(ref: string): string | null {
    const bang = ref.lastIndexOf('!');
    if (bang <= 0) return null;
    const sheet = ref.slice(0, bang);
    return sheet.startsWith("'") && sheet.endsWith("'") && sheet.length >= 2 ? sheet.slice(1, -1).split("''").join("'") : sheet;
}

function span(word: string, numbers: readonly number[]): string {
    const sorted = [...new Set(numbers)].sort((a, b) => a - b);
    if (!sorted.length) return '';
    const first = sorted[0] as number;
    const last = sorted[sorted.length - 1] as number;
    return first === last ? `${word} ${first}` : `${word}s ${first}–${last}`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The format of the selected file, by its extension; the stub words each one its own way. */
export type SelectionFormat = 'pptx' | 'xlsx' | 'docx' | 'pdf';

/** "2 ranges on sheet Data", "2 ranges on sheets Q1 2026, Data". */
function cellsText(refs: readonly string[]): string {
    const sheets = [...new Set(refs.map(sheetOfRef).filter((s): s is string => !!s))];
    const what = count(refs.length, 'range', 'ranges');
    return sheets.length ? `${what} on ${sheets.length === 1 ? 'sheet' : 'sheets'} ${sheets.join(', ')}` : what;
}

/** "2 paragraphs", "1 paragraph and 1 quote on page 3". */
function wordsText(refs: readonly string[], roles: Record<string, string>): string {
    const quotes = refs.filter((r) => roles[r] === 'quote');
    const paragraphs = refs.length - quotes.length;
    const pages = span('page', quotes.map(placeOfRef).filter((p): p is { kind: 'slide' | 'page'; n: number } => !!p).map((p) => p.n));
    const quoteText = quotes.length ? `${count(quotes.length, 'quote', 'quotes')}${pages ? ` on ${pages}` : ''}` : '';
    return [paragraphs ? count(paragraphs, 'paragraph', 'paragraphs') : '', quoteText].filter(Boolean).join(' and ');
}

/** "3 items on slides 2–4", "2 items on pages 1–2". */
function placesText(refs: readonly string[]): string {
    const places = refs.map(placeOfRef).filter((p): p is { kind: 'slide' | 'page'; n: number } => !!p);
    const slides = places.filter((p) => p.kind === 'slide').map((p) => p.n);
    const where = slides.length ? span('slide', slides) : span('page', places.filter((p) => p.kind === 'page').map((p) => p.n));
    return `${count(refs.length, 'item', 'items')}${where ? ` on ${where}` : ''}`;
}

/**
 * The line the stored user message keeps, worded per format: "[Selection: Deck.pptx v3, 3 items on
 * slides 2–4]", "[Selection: Book.xlsx v1, 2 ranges on sheet Data]", "[Selection: Offer.docx v2,
 * 2 paragraphs]", "[Selection: Offer.pdf v1, 2 items on pages 1–2]". The format comes from the name.
 */
export function selectionStub(name: string, version: number, refs: readonly string[], roles: Record<string, string> = {}): string {
    const format = selectionFormatOf(name);
    const what = format === 'xlsx' ? cellsText(refs) : format === 'docx' ? wordsText(refs, roles) : placesText(refs);
    return `[Selection: ${name} v${version}, ${what}]`;
}

const FORMAT_OF_EXTENSION: Readonly<Record<string, SelectionFormat>> = Object.freeze({
    pptx: 'pptx', pptm: 'pptx', xlsx: 'xlsx', xlsm: 'xlsx', docx: 'docx', docm: 'docx', pdf: 'pdf',
});

/** The selection format of a file name ("Book.XLSM" → 'xlsx'), or null. */
export function selectionFormatOf(name: string): SelectionFormat | null {
    const dot = name.lastIndexOf('.');
    return dot < 0 ? null : FORMAT_OF_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? null;
}

const GLANCE_WORDS = 3;
const GLANCE_CHARS = 24;

/** The first words of a selected quote, cut with "…" when there is more: what its chip shows ("Total incl. VAT…"). */
export function quoteGlance(text: string): string {
    const words = [...text].map((c) => (c.trim() === '' ? ' ' : c)).join('').split(' ').filter(Boolean);
    let out = '';
    for (const w of words.slice(0, GLANCE_WORDS)) {
        const next = out ? `${out} ${w}` : w;
        if (next.length > GLANCE_CHARS) { out = out || w.slice(0, GLANCE_CHARS); break; }
        out = next;
    }
    return out.length < words.join(' ').length ? `${out}…` : out;
}

const fraction = (n: number) => Math.min(1, Math.max(0, n)).toFixed(2);
const clip = (text: string) => (text.length > QUOTE_CLIP ? `${text.slice(0, QUOTE_CLIP - 1)}…` : text);

/** What was selected on a PDF's pages, for the model: each quote with its page, each area as page fractions. */
export function pdfSelection(items: readonly PdfItem[], file: string): DescribedSelection {
    const known: string[] = [];
    const unknown: string[] = [];
    const roles: Record<string, string> = {};
    const lines: string[] = [];
    items.forEach((item, i) => {
        if (typeof item === 'string') { unknown.push(item); return; }
        if ('quote' in item) {
            const ref = `page:${item.page}/quote:${i + 1}`;
            known.push(ref);
            roles[ref] = 'quote';
            lines.push(`${ref} ${JSON.stringify(clip(item.quote))}`);
            return;
        }
        const [x, y, w, h] = item.area;
        const ref = `page:${item.page}/area:${i + 1}`;
        known.push(ref);
        roles[ref] = 'area';
        lines.push(`${ref} x ${fraction(x)} y ${fraction(y)} w ${fraction(w)} h ${fraction(h)}`);
    });
    const areas = known.some((r) => roles[r] === 'area') ? ' area = fractions of the page from its top left;' : '';
    const text = known.length ? [`Selection (${file};${areas} PDF text as selected):`, ...lines].join('\n') : '';
    return { text, known, unknown, roles };
}
