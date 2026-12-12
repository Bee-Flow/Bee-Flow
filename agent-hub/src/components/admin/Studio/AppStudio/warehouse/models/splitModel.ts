/**
 * What one row of a model table is, and the choices of "Split into its own table", without React:
 * the sentence of a grain, a first draft from the columns a person selected, and the request the
 * server takes (server: appStudio/warehouse/modelSplit.mts).
 */
import type { Grain, SplitInput, SplitRule, SplitShape } from '@/api/studioWarehouseSplit';

type T = (key: string, fallback: string, values?: Record<string, string | number>) => string;
type Field = { key: string; name: string; type: string };

/** "One row per Order no. and Line", or the person's own words for a row; a sentence for a table that does not say. */
export function grainText(grain: Grain | null | undefined, fields: readonly Field[], t: T): string {
    if (!grain || !grain.fields.length) return t('studio_split.grain.none', 'This table does not say yet what one row is.');
    const names = grain.fields.map((k) => fields.find((f) => f.key === k)?.name || k).join(t('studio_split.grain.and', ' and '));
    return grain.label
        ? t('studio_split.grain.label', 'One row is {label}: {names} is unique', { label: grain.label, names })
        : t('studio_split.grain.per', 'One row per {names}', { names });
}

export interface SplitDraft {
    name: string;
    key: string;
    columns: string[];
    rule: SplitRule;
    order: string;
    unknown: string;
    dropColumns: boolean;
}

const DATE_TYPES = new Set(['date', 'datetime', 'number']);

/**
 * A name for the new table from the display name of its key column: `customer_no` and "Customer no." become
 * "Customer", "Klantnummer" and "Klant nr" become "Klant"; the first letter a capital.
 */
export function nameFromKey(key: string): string {
    const words = key.replace(/[_\s]+/g, ' ').trim();
    const base = words.replace(/\s+(no\.?|nr\.?|nummer|number|num|code|id|key)$/i, '').replace(/^(\p{L}{3,})nummer$/iu, '$1').trim() || words;
    return base ? base.charAt(0).toUpperCase() + base.slice(1) : '';
}

/** The text of the Unknown row: "Unknown (Customer)", "Onbekend (Klant)"; the same pattern reads right in every language. */
export function unknownText(name: string, t: T): string {
    return t('studio_split.unknown_of', 'Unknown ({name})', { name });
}

/** The first draft from the columns a person selected: the first one the key, the others go with it; the newest row decides. */
export function draftOf(selected: readonly string[], fields: readonly Field[], t: T): SplitDraft {
    const key = selected[0] ?? fields[0]?.key ?? '';
    const name = nameFromKey(fields.find((f) => f.key === key)?.name || key);
    const order = fields.find((f) => f.type === 'date' || f.type === 'datetime')?.key ?? '';
    return {
        name, key, columns: selected.slice(1).filter((k) => k !== key),
        rule: order ? 'newest' : 'common', order,
        unknown: unknownText(name, t),
        dropColumns: true,
    };
}

/** A draft with another key: its name and the Unknown row's text follow while they are still the ones proposed. */
export function withKey(d: SplitDraft, key: string, fields: readonly Field[], t: T): SplitDraft {
    const was = draftOf([d.key], fields, t);
    const next = draftOf([key], fields, t);
    return {
        ...d, key, columns: d.columns.filter((c) => c !== key),
        name: d.name === was.name ? next.name : d.name,
        unknown: d.unknown === was.unknown ? next.unknown : d.unknown,
    };
}

/** The columns that may say which row is the newest or the first: dates, times and numbers. */
export function orderColumns(fields: readonly Field[]): Field[] {
    return fields.filter((f) => DATE_TYPES.has(f.type));
}

/** What the server counts for a draft, or null while it is not complete (no key, or the newest without its column). */
export function shapeOf(d: SplitDraft): SplitShape | null {
    if (!d.key || (d.rule === 'newest' && !d.order)) return null;
    return {
        key: [d.key], columns: d.columns.filter((c) => c !== d.key), rule: d.rule,
        ...(d.rule !== 'common' && d.order ? { order: d.order } : {}),
        ...(d.unknown.trim() ? { unknown: d.unknown.trim() } : {}),
    };
}

/** The split request for a complete draft with a name, or null. */
export function inputOf(d: SplitDraft, confirm = false): SplitInput | null {
    const shape = shapeOf(d);
    if (!shape || !d.name.trim()) return null;
    return { ...shape, name: d.name.trim(), ...(d.dropColumns && shape.columns.length ? { dropColumns: true } : {}), ...(confirm ? { confirm: true } : {}) };
}
