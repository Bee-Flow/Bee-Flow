import { isPageableSource } from '../../pagination';
import type { Paging } from '../../pagedSource';
import type { BindingInput, DataBinding } from '../../resolveBinding.types';
import type { GridColumn } from './useGridColumns';

/**
 * The data_grid search box over a large table (spec: data_grid.searchable).
 *
 * The box filters the rows the grid has loaded, in the browser. That is right
 * for a small or static source and wrong for a paged `records` source with more
 * rows than are loaded: a row on page twelve can never match. Over such a
 * source the grid hands the text to the server instead, as the binding's own
 * `search` ({ value, fields }: rows where one of the fields contains the text,
 * through the full-text index where every field has one), debounced, and shows
 * what comes back. Everything else keeps filtering in the browser.
 */

export const GRID_SEARCH_DEBOUNCE_MS = 300;

/** At most this many columns are searched on the server (the server caps a search at 50). */
const MAX_SEARCH_FIELDS = 20;

/**
 * The columns the server can search: shown, a plain field key (not a lookup
 * through a relation), and holding text in the loaded rows. A column whose
 * loaded values are numbers, flags, lists or objects is left out.
 */
export function gridSearchFields(columns: readonly GridColumn[], rows: readonly unknown[]): string[] {
    const out: string[] = [];
    for (const col of columns) {
        const key = col && typeof col.key === 'string' ? col.key : '';
        if (!key || col.hidden || key.includes('.') || out.includes(key)) continue;
        if (holdsText(rows, key)) out.push(key);
        if (out.length >= MAX_SEARCH_FIELDS) break;
    }
    return out;
}

/** Some loaded row holds text under `key`, and none holds anything else there. */
function holdsText(rows: readonly unknown[], key: string): boolean {
    let text = false;
    for (const row of rows) {
        const v = row && typeof row === 'object' ? (row as Record<string, unknown>)[key] : undefined;
        if (typeof v === 'string') text = true;
        else if (v !== null && v !== undefined) return false;
    }
    return text;
}

/** Whether the server holds rows the grid has not loaded. */
export function hasMoreRows(paging: Paging | null | undefined): boolean {
    if (!paging) return false;
    return paging.canNext || (typeof paging.total === 'number' && paging.total > paging.shown);
}

/** Whether the server can be asked: a records read of one table that does not search already. */
export function canSearchOnServer(source: BindingInput | undefined): source is DataBinding {
    return isPageableSource(source) && !(source as DataBinding).search;
}

/** The source with the box's text as its server search; the source itself when there is nothing to search. */
export function withGridSearch(source: BindingInput | undefined, text: string, fields: readonly string[]): BindingInput | undefined {
    const value = text.trim();
    if (!value || !fields.length || !canSearchOnServer(source)) return source;
    return { ...source, search: { value, fields: [...fields] } } as DataBinding;
}
