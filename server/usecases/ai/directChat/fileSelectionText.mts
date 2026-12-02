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

/** Where the refs are: "slides 2–4", "page 3", "Sheet1, Data", or ''. */
function whereText(refs: readonly string[]): string {
    const sheets = [...new Set(refs.map(sheetOfRef).filter((s): s is string => !!s))];
    if (sheets.length) return sheets.join(', ');
    const places = refs.map(placeOfRef).filter((p): p is { kind: 'slide' | 'page'; n: number } => !!p);
    const slides = places.filter((p) => p.kind === 'slide').map((p) => p.n);
    const pages = places.filter((p) => p.kind === 'page').map((p) => p.n);
    return slides.length ? span('slide', slides) : span('page', pages);
}

/** The line the stored user message keeps: "[Selection: Deck.pptx v3, 3 items on slides 2–4]". */
export function selectionStub(name: string, version: number, refs: readonly string[], roles: Record<string, string> = {}): string {
    const paragraphs = refs.length > 0 && refs.every((r) => roles[r] === 'paragraph');
    const noun = paragraphs ? (refs.length === 1 ? 'paragraph' : 'paragraphs') : (refs.length === 1 ? 'item' : 'items');
    const where = whereText(refs);
    return `[Selection: ${name} v${version}, ${refs.length} ${noun}${where ? ` on ${where}` : ''}]`;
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
