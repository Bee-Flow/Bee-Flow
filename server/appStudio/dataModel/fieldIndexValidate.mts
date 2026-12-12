/**
 * App Studio data model: the field options `indexed` and `fulltext`. Called by
 * validateDataModel after the per-field checks; silent for a model that uses
 * neither, so every existing model validates exactly as before.
 *
 *   indexed   true: a one-column index on the field (the same index as a
 *             `table.indexes` entry on that one field). The field needs a
 *             stored column: not a lookup, rollup, many relation or read-time
 *             computed field. A stored computed field can have one.
 *   indexReason  why a save marked it (measureCanonical.mts): "measure_date" or
 *             "link"; absent when a person marked it. Means nothing without `indexed`.
 *   fulltext  true: word search on the field through an index
 *             (core/dataEngine/dataModel/fulltext.mts). A text or richtext field.
 *
 * Both only on a table with its own rows: a linked Studio table has no index of
 * this app. `false` and `null` mean the same as leaving the option out.
 */

import { hasOwnColumn } from '../../core/dataEngine/dataModel/computedDeps.mts';
import type { DepField } from '../../core/dataEngine/dataModel/computedDeps.mts';

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSwitch = (v: unknown): boolean => v === undefined || v === null || typeof v === 'boolean';

/** Why a save marked a field as indexed (measureCanonical.mts). */
export const INDEX_REASONS: readonly string[] = Object.freeze(['measure_date', 'link']);

/** The types a word-search index can read. */
export const FULLTEXT_FIELD_TYPES: readonly string[] = Object.freeze(['text', 'richtext']);

function fieldErrors(field: Record<string, unknown>, ownStorage: boolean, fw: string): string[] {
    const errors: string[] = [];
    if (!isSwitch(field.indexed)) errors.push(`${fw}.indexed must be true or null`);
    if (!isSwitch(field.fulltext)) errors.push(`${fw}.fulltext must be true or null`);
    if (field.indexReason !== undefined && field.indexReason !== null && !INDEX_REASONS.includes(String(field.indexReason))) {
        errors.push(`${fw}.indexReason must be one of ${INDEX_REASONS.join(', ')}`);
    }
    if (field.indexed === true) {
        if (!ownStorage) errors.push(`${fw}.indexed: only a table with its own rows takes indexes`);
        else if (!hasOwnColumn(field as unknown as DepField)) {
            errors.push(`${fw}.indexed: a ${String(field.type)} field without a stored column cannot be indexed (a lookup, rollup, many relation or read-time computed field)`);
        }
    }
    if (field.fulltext === true) {
        if (!ownStorage) errors.push(`${fw}.fulltext: only a table with its own rows takes word search`);
        else if (!FULLTEXT_FIELD_TYPES.includes(String(field.type))) {
            errors.push(`${fw}.fulltext: word search is for a text or richtext field, not a ${String(field.type)} field`);
        }
    }
    return errors;
}

/** Every finding about `indexed` and `fulltext` in a model. */
export function fieldIndexErrors(model: { tables?: unknown }): string[] {
    const tables = Array.isArray(model.tables) ? model.tables : [];
    const errors: string[] = [];
    tables.forEach((table, ti) => {
        if (!isObj(table) || !Array.isArray(table.fields)) return;
        const ownStorage = table.source === undefined || table.source === null;
        table.fields.forEach((field, fi) => {
            if (isObj(field)) errors.push(...fieldErrors(field, ownStorage, `tables[${ti}].fields[${fi}]`));
        });
    });
    return errors;
}
