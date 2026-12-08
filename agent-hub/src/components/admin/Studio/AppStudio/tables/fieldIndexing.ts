import { hasColumn } from './linkedFieldsModel';
import type { ModelField } from './tablesManagerModel';

/**
 * A field's own index options (server: dataModel `field.indexed` and `field.fulltext`).
 * `indexed` asks for a one-column index, `fulltext` for word search on a text column.
 * Both are written as `true` or left out, never `false`, so a field nobody touched
 * stays exactly as it was stored. Own-storage tables only (the caller hides them
 * for a linked table).
 */

export type IndexFlag = 'indexed' | 'fulltext';

const WORD_SEARCH_TYPES = new Set(['text', 'richtext']);

/** A field with a stored column can carry an index. */
export function canIndex(field: ModelField): boolean {
    return hasColumn(field);
}

/** Word search is for text and rich text columns. */
export function canWordSearch(field: ModelField): boolean {
    return WORD_SEARCH_TYPES.has(field.type || 'text') && hasColumn(field);
}

export function withFieldFlag(field: ModelField, flag: IndexFlag, on: boolean): ModelField {
    if (on) return { ...field, [flag]: true };
    if (!(flag in field)) return field;
    const next = { ...field };
    delete next[flag];
    return next;
}

/** After a type change: drop the options the new type cannot carry. */
export function withIndexingForType(field: ModelField): ModelField {
    let next = field;
    if (next.indexed && !canIndex(next)) next = withFieldFlag(next, 'indexed', false);
    if (next.fulltext && !canWordSearch(next)) next = withFieldFlag(next, 'fulltext', false);
    return next;
}
