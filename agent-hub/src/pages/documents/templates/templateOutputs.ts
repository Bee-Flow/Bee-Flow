// Templates sorted by what they make: a PDF (the designed templates of the library and the built-in quote, invoice,
// letter, …), a Word file (the person's Word templates, a .docx with {{fields}}) or a PowerPoint (deck templates of
// the library and the built-in decks). Pure, so the grouping is tested without a page.

import type { WordTemplate } from '@/api/queries/wordTemplates';
import type { LibraryRow, Starter } from '../documentQueries';

export type TemplateOutput = 'pdf' | 'word' | 'pptx';
export const OUTPUTS: readonly TemplateOutput[] = ['pdf', 'word', 'pptx'];

/** A library template row; the list answer carries its description too. */
export type TemplateRow = LibraryRow & { description?: string };

/** One template of any kind, as a row of the Templates tab shows it. */
export type TemplateItem =
    | { source: 'library'; id: string; name: string; output: TemplateOutput; row: TemplateRow }
    | { source: 'builtin'; id: string; name: string; output: TemplateOutput; starter: Starter }
    | { source: 'word'; id: string; name: string; output: 'word'; template: WordTemplate };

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
            .map((row): TemplateItem => ({ source: 'library', id: row.id, name: row.name, output: outputOfDocType(row.docType), row })),
        ...word.map((template): TemplateItem => ({ source: 'word', id: `word:${template.id}`, name: template.name || template.fileName || '', output: 'word', template })),
        ...starters.map((starter): TemplateItem => ({ source: 'builtin', id: `builtin:${starter.id}`, name: starter.name, output: outputOfDocType(starter.docType), starter })),
    ];
}

/** The text an item is found by: its name and what it is for. */
function searchTextOf(item: TemplateItem): Array<string | undefined> {
    if (item.source === 'library') return [item.name, item.row.description];
    if (item.source === 'word') return [item.name, item.template.description, item.template.fileName];
    return [item.name, item.starter.description];
}

export type TemplateGroups = Record<TemplateOutput, TemplateItem[]>;

/** The items in their three groups, narrowed to the search and to one output when one is chosen. */
export function groupTemplates(items: readonly TemplateItem[], { query = '', output = null }: { query?: string; output?: TemplateOutput | null } = {}): TemplateGroups {
    const groups: TemplateGroups = { pdf: [], word: [], pptx: [] };
    for (const item of items) {
        if (output && item.output !== output) continue;
        if (!matchesQuery(query, ...searchTextOf(item))) continue;
        groups[item.output].push(item);
    }
    return groups;
}

/**
 * The groups to show: one that has templates, or one the person may add to while nothing narrows the list (an empty
 * group then says how to start one). A search or an output chip hides the empty ones.
 */
export function shownOutputs(groups: TemplateGroups, { canAdd, narrowed }: { canAdd: Record<TemplateOutput, boolean>; narrowed: boolean }): TemplateOutput[] {
    return OUTPUTS.filter((o) => groups[o].length > 0 || (!narrowed && canAdd[o]));
}

/** From this many templates on, the tab offers a search field and the output chips. */
export const LONG_LIST = 7;

/** How many fields a template asks for: a designed or built-in one from its contract, a Word one from its tags. */
export function fieldCountOf(item: TemplateItem): number | null {
    if (item.source === 'word') return item.template.fields?.length ?? null;
    if (item.source === 'builtin') return item.starter.settings?.contract?.parameters?.length ?? null;
    return null;
}
