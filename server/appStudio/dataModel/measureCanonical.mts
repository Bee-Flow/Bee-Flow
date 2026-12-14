/**
 * The canonical form of `model.measures`, and the indexes a save puts under them.
 *
 * A measure gets an id (`msr_` and six hex) and a key when it has none; nothing else is repaired
 * (measureValidate.mts judges the rest, by name). A model without measures keeps no `measures`
 * key, so it canonicalises byte-identically to before.
 *
 * INDEXES. A save marks `indexed: true` on the fields a measure filters and groups by most: its
 * `dateField`, and every relation field along the paths it reads. The migration of that save
 * builds them like any other index (and the migration preview lists them); a field already
 * indexed is left alone, and removing a measure leaves its indexes in place. A model table gets
 * them too: its refresh builds them on the next table before the swap (shadowSwap.mts).
 *
 * A field it marks also gets `indexReason`: "measure_date" for a date field, "link" for a relation
 * field on a path, so the Speed panel can say why the index is there (warehouse/modelSpeed.mts). A
 * field a person marked has none.
 */

import { createRequire } from 'node:module';
import { measuresOf, isCalc } from '../../core/dataEngine/measures/measureCalc.mts';
import { pathsRead } from '../../core/dataEngine/measures/measureAccess.mts';
import { ANY_HOPS, findTable, tableRefusal, walkPath, type Model, type Table, type Field } from '../../core/dataEngine/measures/measurePaths.mts';

const nodeRequire = createRequire(import.meta.url);
const { hex6 } = nodeRequire('../../core/dataEngine/dataModel/ids') as { hex6(): string };
const { KEY_RE } = nodeRequire('../../core/dataEngine/dataModel/vocabulary') as { KEY_RE: RegExp };

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

export function newMeasureId(): string {
    return `msr_${hex6()}`;
}

function slug(text: unknown): string {
    const s = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 63);
    return KEY_RE.test(s) ? s : '';
}

/** The measures of `src` with ids and keys, or undefined when it has none. */
export function canonicalMeasures(src: unknown, repairs: string[]): Record<string, unknown>[] | undefined {
    if (!isObject(src) || !Array.isArray(src.measures) || src.measures.length === 0) return undefined;
    const usedIds = new Set<string>();
    const usedKeys = new Set<string>();
    return src.measures.map((raw) => {
        if (!isObject(raw)) return raw as Record<string, unknown>;
        const m = { ...raw };
        if (typeof m.id !== 'string' || !/^msr_[a-z0-9]{4,}$/.test(m.id) || usedIds.has(m.id)) {
            m.id = newMeasureId();
            repairs.push(`assigned id ${m.id} to a measure`);
        }
        usedIds.add(m.id as string);
        if (typeof m.key !== 'string' || !KEY_RE.test(m.key)) {
            const base = slug(m.key || m.name) || `measure_${(m.id as string).slice(4)}`;
            let key = base;
            for (let n = 2; usedKeys.has(key); n += 1) key = `${base}_${n}`.slice(0, 63);
            repairs.push(`measure key ${JSON.stringify(m.key ?? null)} → "${key}"`);
            m.key = key;
        }
        usedKeys.add(m.key as string);
        return m;
    });
}

/** The data model version a model needs: 2 once it holds measures or a calendar, else 1. */
export function measuresModelVersion(model: unknown): number {
    if (!isObject(model)) return 1;
    return (Array.isArray(model.measures) && model.measures.length > 0) || isObject(model.calendar) ? 2 : 1;
}

export { canonicalCalendar } from './calendarValidate.mts';

/** Why a save marked a field as indexed (the header; fieldIndexValidate.mts INDEX_REASONS). */
type IndexReason = 'measure_date' | 'link';

function markIndexed(table: Table, field: Field, reason: IndexReason, at: { done: Set<string>; repairs: string[] }): void {
    const id = `${String(table.key)}.${String(field.key)}`;
    // A column every table has (created_at) is no field of the table: it has its own index already.
    if (at.done.has(id) || field.indexed === true || !(Array.isArray(table.fields) && table.fields.includes(field))) return;
    at.done.add(id);
    field.indexed = true;
    field.indexReason = reason;
    at.repairs.push(`indexed "${id}" for a measure`);
}

/**
 * Marks the indexes the measures read (see the header) on the tables of `model`, which this
 * function may change: canonicalize hands it its own copies. Returns the fields it marked, as
 * "table.field".
 */
export function indexMeasureFields(model: Model, repairs: string[]): string[] {
    const done = new Set<string>();
    const at = { done, repairs };
    for (const m of measuresOf(model)) {
        if (isCalc(m)) continue;
        const table = findTable(model, m.table);
        if (!table || tableRefusal(table)) continue;
        const date = typeof m.dateField === 'string' ? walkPath(model, table, m.dateField, 0) : null;
        if (date && !('error' in date)) markIndexed(date.table, date.field, 'measure_date', at);
        for (const path of pathsRead(m)) {
            const walked = walkPath(model, table, path, ANY_HOPS);
            if ('error' in walked) continue;
            for (const hop of walked.hops) if (!tableRefusal(hop.from)) markIndexed(hop.from, hop.field, 'link', at);
        }
    }
    return [...done];
}
