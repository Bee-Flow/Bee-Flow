// The templates of the Templates tab: what each makes (a PDF: the designed templates of the library and the built-in
// quote, invoice, letter, …; a Word file: the person's Word templates, a .docx with {{fields}}; a PowerPoint: deck
// templates of the library and the built-in decks), how the search and an output chip narrow them, the counts on the
// chips, their order (the built-ins last, in a section of their own) and what a built-in one asks for. Pure, so it is
// tested without a page.

import type { WordTemplate } from '@/api/queries/wordTemplates';
import type { LibraryRow, Starter } from '../documentQueries';
import type { Family } from '../overview/families';

export type TemplateOutput = 'pdf' | 'word' | 'pptx';
export const OUTPUTS: readonly TemplateOutput[] = ['pdf', 'word', 'pptx'];

/** The family of the Documents tab a template's output belongs to: its chip's glyph and name. */
export const FAMILY_OF_OUTPUT: Record<TemplateOutput, Family> = { pdf: 'pdf', word: 'word', pptx: 'powerpoint' };

/** How the tab orders its templates: by when they changed (newest first) or by name. */
export type TemplateSort = 'updated' | 'name';

/** A library template row; the list answer carries its description too. */
type TemplateRow = LibraryRow & { description?: string };

interface ItemBase { id: string; name: string; updatedAt?: string | null }

/** One template of any kind, as a row or card of the Templates tab shows it. */
export type TemplateItem =
    | ItemBase & { source: 'library'; output: TemplateOutput; row: TemplateRow }
    | ItemBase & { source: 'builtin'; output: TemplateOutput; starter: Starter }
    | ItemBase & { source: 'word'; output: 'word'; template: WordTemplate };

/** What a designed template or a built-in makes when it is used: a deck makes a PowerPoint, everything else a PDF. */
export const outputOfDocType = (docType: string | undefined): TemplateOutput => (docType === 'presentation' ? 'pptx' : 'pdf');

export interface TemplateSources {
    rows: readonly TemplateRow[];
    starters: readonly Starter[];
    word: readonly WordTemplate[];
}

const matchesQuery = (query: string, ...texts: Array<string | undefined>): boolean => {
    const q = query.trim().toLocaleLowerCase();
    return !q || texts.some((t) => (t || '').toLocaleLowerCase().includes(q));
};

/** Every template as one item, the person's own and the organisation's first, then the Word templates, the built-ins last. */
export function templateItems({ rows, starters, word }: TemplateSources): TemplateItem[] {
    return [
        ...rows.filter((r) => r.kind !== 'section' && r.docType !== 'spreadsheet' && r.docType !== 'notebook')
            .map((row): TemplateItem => ({ source: 'library', id: row.id, name: row.name, output: outputOfDocType(row.docType), updatedAt: row.updatedAt ?? null, row })),
        ...word.map((template): TemplateItem => ({
            source: 'word', id: `word:${template.id}`, name: template.name || template.fileName || '', output: 'word', updatedAt: template.updatedAt || template.createdAt || null, template,
        })),
        ...starters.map((starter): TemplateItem => ({ source: 'builtin', id: `builtin:${starter.id}`, name: starter.name, output: outputOfDocType(starter.docType), starter })),
    ];
}

/**
 * The text an item is found by: its name, and for a Word template its file name. A designed template's description
 * is the brief Bee writes it from, not words a person searches for.
 */
function searchTextOf(item: TemplateItem): Array<string | undefined> {
    return item.source === 'word' ? [item.name, item.template.fileName] : [item.name];
}

/** The items narrowed to the search and to one output when one is chosen. */
export function narrowTemplates(items: readonly TemplateItem[], { query = '', output = null }: { query?: string; output?: TemplateOutput | null } = {}): TemplateItem[] {
    return items.filter((item) => (!output || item.output === output) && matchesQuery(query, ...searchTextOf(item)));
}

/** How many templates each output chip holds, and "All". */
export function outputCounts(items: readonly TemplateItem[]): Record<TemplateOutput | 'all', number> {
    const counts = { all: items.length, pdf: 0, word: 0, pptx: 0 };
    for (const item of items) counts[item.output] += 1;
    return counts;
}

const timeOf = (item: TemplateItem): number => {
    const at = item.updatedAt ? Date.parse(item.updatedAt) : Number.NaN;
    return Number.isNaN(at) ? Number.NEGATIVE_INFINITY : at;
};

/**
 * The order on screen: the templates of the reader and the organisation by when they changed (newest first, one
 * without a date last) or by name; the built-ins after them, in their own order, or by name.
 */
export function sortTemplates(items: readonly TemplateItem[], sort: TemplateSort): TemplateItem[] {
    const byName = (a: TemplateItem, b: TemplateItem) => a.name.localeCompare(b.name);
    const own = items.filter((i) => i.source !== 'builtin');
    const builtins = items.filter((i) => i.source === 'builtin');
    if (sort === 'name') return [...own.sort(byName), ...builtins.sort(byName)];
    return [...own.sort((a, b) => timeOf(b) - timeOf(a)), ...builtins];
}

export interface TemplateSection { id: 'own' | 'builtin'; items: TemplateItem[] }

/** What the reader and the organisation made, then the built-ins under their own heading; an empty one is left out. */
export function templateSections(items: readonly TemplateItem[]): TemplateSection[] {
    const sections: TemplateSection[] = [
        { id: 'own', items: items.filter((i) => i.source !== 'builtin') },
        { id: 'builtin', items: items.filter((i) => i.source === 'builtin') },
    ];
    return sections.filter((s) => s.items.length > 0);
}

/** A built-in template as the server sends it: its body (a page's HTML, a deck's outline) and styles besides its fields. */
type StarterBody = Starter & { bodyHtml?: string; css?: string };

/** What a field is called on the form: its label, else its key. */
function labelOf(parameter: unknown): string {
    if (!parameter || typeof parameter !== 'object') return '';
    const { label, key } = parameter as Record<string, unknown>;
    if (typeof label === 'string' && label) return label;
    return typeof key === 'string' ? key : '';
}

/** The label every field of a template defines, by its key, the fields of a repeated row included. */
export function fieldLabels(parameters: readonly unknown[], into = new Map<string, string>()): Map<string, string> {
    for (const parameter of parameters) {
        if (!parameter || typeof parameter !== 'object') continue;
        const { key, label, fields } = parameter as Record<string, unknown>;
        if (typeof key === 'string' && typeof label === 'string' && label.trim()) into.set(key, label.trim());
        if (Array.isArray(fields)) fieldLabels(fields, into);
    }
    return into;
}

/** A field's path as words, for a field without a label: "customer.name" and "customerName" read "Customer name". */
export function readablePath(key: string): string {
    const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[._\-\s]+/).filter(Boolean).join(' ').toLocaleLowerCase();
    return words.charAt(0).toLocaleUpperCase() + words.slice(1);
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A template's page with its gaps shown the way the server prints a template's PDF (core/documents/templatePlaceholders
 * placeholderText): every {{field}} as its [label], or its path made readable where it has none; the tags of a
 * repeated row or a condition are left out, so the row shows once. A gap already drawn as its bracketed path
 * ("[customer.name]") reads the same way. Scripts and styles are code, not text: they are left as they are.
 */
export function showGaps(html: string, labels: ReadonlyMap<string, string>): string {
    return outsideScripts(html, (text) => {
        const gaps = text.replace(/\{\{\s*([^}]*?)\s*\}\}/g, (_, token: string) => {
            if (/^[#/^]/.test(token)) return '';
            return `[${escapeHtml(labels.get(token) || readablePath(token))}]`;
        });
        // A page drawn with its gaps already bracketed by their path ("[customer.name]", "[title]"): the same words.
        return gaps.replace(/\[([a-z][A-Za-z0-9_.]*)\]/g, (_, path: string) => `[${escapeHtml(labels.get(path) || readablePath(path))}]`);
    });
}

/** A `<script>` or `<style>` element with its contents (to the end of the page when it is not closed). */
const SCRIPT_OR_STYLE = /<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;

/** The page with `edit` applied to everything but the contents of its scripts and styles, which stay byte for byte. */
function outsideScripts(html: string, edit: (text: string) => string): string {
    let out = '';
    let at = 0;
    for (const match of html.matchAll(SCRIPT_OR_STYLE)) {
        out += edit(html.slice(at, match.index)) + match[0];
        at = match.index + match[0].length;
    }
    return out + edit(html.slice(at));
}

/** A plain sheet of A4 for a built-in page: no house style yet (it gets the reader's once a document is made). */
const STARTER_PAPER_CSS = ':root{--doc-accent:#1f2937}html,body{margin:0;background:#fff}'
    + 'body{box-sizing:border-box;width:794px;min-height:1123px;padding:60px;font:11pt/1.5 ui-sans-serif,system-ui,sans-serif;color:#1a1d21}'
    + '.doc-header{display:flex;justify-content:space-between;color:#6b7280;font-size:9pt}h1{margin:12pt 0}';

/**
 * A built-in page template as a page to look at: its own body and styles on a plain sheet, every field shown as its
 * [label] and a repeated row once. Null for a deck (an outline, not a page) or a starter without a body.
 */
export function starterPaperHtml(starter: StarterBody): string | null {
    const body = starter.bodyHtml ?? '';
    if (starter.docType === 'presentation' || !body.trim().startsWith('<')) return null;
    const filled = showGaps(body, fieldLabels(starter.settings?.contract?.parameters ?? []));
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${STARTER_PAPER_CSS}${starter.css ?? ''}</style></head><body>${filled}</body></html>`;
}

/** The cover as a deck draws it by default: a deep blue slide, the title large and white, the line under it softer. */
const STARTER_SLIDE_CSS = 'html,body{margin:0}body{box-sizing:border-box;width:1123px;height:632px;padding:0 96px;display:flex;flex-direction:column;'
    + 'justify-content:center;background:#173a5e;color:#fff;font-family:ui-sans-serif,system-ui,sans-serif}'
    + 'h1{margin:0 0 20px;font-size:60px;line-height:1.1;font-weight:700}p{margin:0;font-size:28px;color:#c9d6e3}';

/**
 * A built-in deck's first slide to look at: its cover ("# " title and the line under it), every field shown as its
 * [label]. Null for a page template or a deck without a cover.
 */
export function starterSlideHtml(starter: StarterBody): string | null {
    if (starter.docType !== 'presentation') return null;
    const lines = (starter.bodyHtml ?? '').split('\n').map((line) => line.trim());
    const at = lines.findIndex((line) => line.startsWith('# '));
    if (at < 0) return null;
    const rest = lines.slice(at + 1);
    const end = rest.findIndex((line) => line.startsWith('#'));
    const under = (end < 0 ? rest : rest.slice(0, end)).find((line) => line && !line.startsWith('<!--')) ?? '';
    const labels = fieldLabels(starter.settings?.contract?.parameters ?? []);
    const title = showGaps(escapeHtml((lines[at] as string).slice(2)), labels);
    const line = under ? `<p>${showGaps(escapeHtml(under), labels)}</p>` : '';
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${STARTER_SLIDE_CSS}</style></head><body><h1>${title}</h1>${line}</body></html>`;
}

/**
 * What a built-in template is made of, in words: what the person fills in and, for a deck, its slides (the "## "
 * headings of its outline that are not a {{field}} of their own).
 */
export function builtinOutline(starter: StarterBody): { fields: string[]; slides: string[] } {
    const fields = (starter.settings?.contract?.parameters ?? []).map(labelOf).filter(Boolean);
    if (starter.docType !== 'presentation') return { fields, slides: [] };
    const slides = (starter.bodyHtml ?? '').split('\n')
        .filter((line) => line.startsWith('## '))
        .map((line) => line.slice(3).trim())
        .filter((title) => title && !title.includes('{{'));
    return { fields, slides };
}

/** How many fields a template asks for: a designed or built-in one from its contract, a Word one from its tags. */
export function fieldCountOf(item: TemplateItem): number | null {
    if (item.source === 'word') return item.template.fields?.length ?? null;
    if (item.source === 'builtin') return item.starter.settings?.contract?.parameters?.length ?? null;
    return null;
}
