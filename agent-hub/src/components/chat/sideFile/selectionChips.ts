// How a selection in the file panel reads as chips ("Slide 3 · Title", "Sheet1 · B2:D9",
// "“Payment within 30…”", "Page 2 · area"), what a turn sends for it, and how a sent message's
// stored selection comes back as items.
import type { Box } from '@/api/queries/filePreviews';
import type { FileSelection, SelectedItem } from './fileSelection';

/** At most this many items go with one message (the server's limit). */
export const MAX_SELECTED = 20;
/** More chips than this collapse into one ("5 items on slides 2–4"). */
const CHIPS_SHOWN = 3;
/** Words of a quote a chip shows. */
const QUOTE_WORDS = 3;
const QUOTE_CHARS = 24;

type T = (key: string, fallback: string, params?: Record<string, unknown>) => string;

const ROLE_WORDS: Readonly<Record<string, [string, string]>> = Object.freeze({
    title: ['chat_file_viewer.role_title', 'Title'],
    subtitle: ['chat_file_viewer.role_subtitle', 'Subtitle'],
    body: ['chat_file_viewer.role_body', 'Text'],
    picture: ['chat_file_viewer.role_picture', 'Picture'],
    footer: ['chat_file_viewer.role_footer', 'Footer'],
    number: ['chat_file_viewer.role_number', 'Slide number'],
    decoration: ['chat_file_viewer.role_decoration', 'Shape'],
    background: ['chat_file_viewer.role_background', 'Background picture'],
    table: ['chat_file_viewer.role_table', 'Table'],
    chart: ['chat_file_viewer.role_chart', 'Chart'],
    media: ['chat_file_viewer.role_media', 'Video'],
    graphic: ['chat_file_viewer.role_graphic', 'Graphic'],
});

/** Roles of cells of a workbook (the panel's own, and what the server's Excel selection calls them). */
const CELL_ROLES = new Set(['cells', 'range', 'columns', 'rows', 'sheet']);

/** Roles of things on a page of a Word file or a PDF (their chips count pages, not slides). */
const PAGE_ROLES = new Set(['quote', 'area', 'paragraph']);

/** A shape on a slide ("s2/7"), not cells, a Word paragraph or something on a page. */
const isSlideObject = (item: SelectedItem): boolean => !CELL_ROLES.has(item.role) && !PAGE_ROLES.has(item.role) && item.role !== 'slide' && item.ref.startsWith('s');

/** The first words of a quote, cut with "…" when there is more ("Payment within 30…"). */
export function firstWords(text: string): string {
    const words = text.split(/\s+/).filter(Boolean);
    let out = '';
    for (const w of words.slice(0, QUOTE_WORDS)) {
        const next = out ? `${out} ${w}` : w;
        if (next.length > QUOTE_CHARS) { out = out || w.slice(0, QUOTE_CHARS); break; }
        out = next;
    }
    return out.length < words.join(' ').length ? `${out}…` : out;
}

/** A sheet's name as a person reads it: `'Q3'` → Q3, `'It''s'` → It's. */
function sheetName(name: string): string {
    return name.length >= 2 && name.startsWith("'") && name.endsWith("'") ? name.slice(1, -1).split("''").join("'") : name;
}

/** "Sheet1!B2:D9" → ["Sheet1", "B2:D9"]; a quoted name loses its quotes. */
function splitCellRef(ref: string): [string, string] | null {
    const bang = ref.lastIndexOf('!');
    if (bang <= 0) return null;
    return [sheetName(ref.slice(0, bang)), ref.slice(bang + 1)];
}

function pageItemLabel(item: SelectedItem, t: T): string {
    const page = item.slide;
    // A paragraph found from selected text keeps that text's first words (stored with the message): the chip reads as sent.
    if (item.role === 'paragraph' && !item.quote) return t('chat_file_viewer.chip_paragraph', 'Paragraph');
    if (item.role === 'area') return t('chat_file_viewer.chip_page_area', 'Page {page} · area', { page });
    if (!item.quote) return t('chat_file_viewer.chip_page_text', 'Page {page} · text', { page });
    const text = firstWords(item.quote);
    return item.onPage
        ? t('chat_file_viewer.chip_page_quote', 'Page {page} · “{text}”', { page, text })
        : t('chat_file_viewer.chip_quote', '“{text}”', { text });
}

/** "Slide 3 · Title", "Slide 4", "Sheet1 · B2:D9", "“Payment within 30…”", "Page 1 · area". */
function itemLabel(item: SelectedItem, t: T): string {
    if (CELL_ROLES.has(item.role)) {
        const split = splitCellRef(item.ref);
        // A whole sheet (its corner, Ctrl+A) is one item whose ref is the sheet's name: "Sheet Q3".
        return split
            ? t('chat_file_viewer.chip_cells', '{sheet} · {range}', { sheet: split[0], range: split[1] })
            : t('chat_file_panel.chip_sheet', 'Sheet {sheet}', { sheet: sheetName(item.ref) });
    }
    if (PAGE_ROLES.has(item.role)) return pageItemLabel(item, t);
    if (item.role === 'slide') return t('chat_file_viewer.chip_slide', 'Slide {slide}', { slide: item.slide });
    // One paragraph of a text shape (the line clicked): its first words, not the whole box's kind.
    if (item.quote) return t('chat_file_viewer.chip_object_quote', 'Slide {slide} · “{text}”', { slide: item.slide, text: firstWords(item.quote) });
    const [key, fallback] = ROLE_WORDS[item.role] ?? ['chat_file_viewer.role_object', 'Object'];
    return t('chat_file_viewer.chip_object', 'Slide {slide} · {what}', { slide: item.slide, what: t(key, fallback) });
}

export interface Chip {
    /** The refs this chip stands for (one, or all of them when collapsed). */
    refs: string[];
    label: string;
}

function collapsedLabel(items: readonly SelectedItem[], t: T): string {
    const count = items.length;
    const places = items.map((i) => i.slide).filter((n) => n > 0);
    if (!places.length || items.some((i) => CELL_ROLES.has(i.role))) return t('chat_file_viewer.chip_many_plain', '{count} items', { count });
    const from = Math.min(...places);
    const to = Math.max(...places);
    if (items.every((i) => PAGE_ROLES.has(i.role))) {
        return from === to
            ? t('chat_file_viewer.chip_many_one_page', '{count} items on page {page}', { count, page: from })
            : t('chat_file_viewer.chip_many_pages', '{count} items on pages {from}–{to}', { count, from, to });
    }
    return from === to
        ? t('chat_file_viewer.chip_many_one_slide', '{count} items on slide {slide}', { count, slide: from })
        : t('chat_file_viewer.chip_many', '{count} items on slides {from}–{to}', { count, from, to });
}

/** The chips of a selection: one per item, or one "5 items on slides 2–4" chip for more than three. */
export function selectionChips(items: readonly SelectedItem[], t: T): Chip[] {
    if (items.length <= CHIPS_SHOWN) return items.map((i) => ({ refs: [i.ref], label: itemLabel(i, t) }));
    return [{ refs: items.map((i) => i.ref), label: collapsedLabel(items, t) }];
}

type PayloadItem = string | { ref: string; quote: string } | { page: number; quote: string } | { page: number; area: Box };

/** What one item sends: its ref, or the text or rectangle it is (null: nothing the server can read). */
function payloadItem(item: SelectedItem): PayloadItem | null {
    if (item.role === 'quote') return item.quote ? { page: item.slide, quote: item.quote } : null;
    if (item.role === 'area') return item.area ? { page: item.slide, area: item.area } : null;
    // One paragraph of a slide's text shape: the shape and the text of the line clicked.
    if (item.quote && isSlideObject(item)) return { ref: item.ref, quote: item.quote };
    return item.ref;
}

export interface SelectionPayload { name: string; version: number; items: PayloadItem[]; pageCount?: number }

/** What a turn sends: the file, the version on screen and the items; null when nothing is selected. */
export function selectionPayload(selection: FileSelection | null | undefined): SelectionPayload | null {
    if (!selection || selection.items.length === 0) return null;
    const items = selection.items.slice(0, MAX_SELECTED).map(payloadItem).filter((i): i is PayloadItem => i !== null);
    if (!items.length) return null;
    const pageCount = selection.pageCount && selection.pageCount > 0 ? { pageCount: selection.pageCount } : {};
    return { name: selection.name, version: selection.version, items, ...pageCount };
}

/** The slide ("s4/7", "s4/bg") or page ("page:2/quote:1") of a ref, or 0. */
function placeOfRef(ref: string): number {
    const page = ref.startsWith('page:');
    if (!page && !ref.startsWith('s')) return 0;
    const rest = ref.slice(page ? 5 : 1);
    const slash = rest.indexOf('/');
    const n = Number(rest.slice(0, slash < 0 ? undefined : slash));
    return Number.isInteger(n) && n > 0 ? n : 0;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A kept item: whole (a live message keeps them as the panel had them), or rebuilt from a ref and its role. */
function keptItem(raw: unknown, roles: Record<string, unknown>): SelectedItem | null {
    if (typeof raw === 'string') {
        const role = typeof roles[raw] === 'string' ? roles[raw] as string : raw.endsWith('/bg') ? 'slide' : raw.includes('!') ? 'cells' : '';
        return { ref: raw, slide: placeOfRef(raw), role };
    }
    if (!isRecord(raw) || typeof raw.ref !== 'string' || typeof raw.role !== 'string') return null;
    const item: SelectedItem = { ref: raw.ref, slide: typeof raw.slide === 'number' ? raw.slide : placeOfRef(raw.ref), role: raw.role };
    if (typeof raw.quote === 'string') item.quote = raw.quote;
    if (Array.isArray(raw.area) && raw.area.length === 4) item.area = raw.area as Box;
    if (raw.onPage === true) item.onPage = true;
    return item;
}

/**
 * The items a message kept: a live message's own items (`selected`), else the stored refs with their
 * roles ({ items: [ref], roles: { ref: role } }), for its chips in the history and for a resend.
 */
export function storedItems(stored: { items?: unknown; roles?: unknown; selected?: unknown } | null | undefined): SelectedItem[] {
    const roles = isRecord(stored?.roles) ? stored.roles : {};
    const source = Array.isArray(stored?.selected) ? stored.selected : Array.isArray(stored?.items) ? stored.items : [];
    return source.map((raw) => keptItem(raw, roles)).filter((i): i is SelectedItem => i !== null);
}
