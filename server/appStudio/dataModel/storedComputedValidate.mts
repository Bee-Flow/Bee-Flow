/**
 * App Studio data model: what the stored computed fields of a table may read
 * (core/dataEngine/dataModel/computedDeps.mts). Called by validateDataModel
 * after the per-field checks; silent for a model without stored computed
 * fields.
 *
 * A stored computed field is computed by the database from the columns of its
 * own row (a generated column on SQLite, a column the table's row trigger
 * assigns on Postgres):
 *   - a name that is not a column of the table is refused here, with the fields
 *     that read it named, instead of by the database halfway through a save.
 *     That is also what refuses removing (or renaming) a field while a stored
 *     computed field still reads it;
 *   - stored computed fields that read each other in a circle are refused.
 *
 * A chain of stored computed fields has no length limit of its own: neither
 * engine writes a field's rule out into the fields that read it.
 *
 * Only tables with their own rows: the columns of a linked Studio table are not
 * this model's.
 */

import { findCycle, missingReads } from '../../core/dataEngine/dataModel/computedDeps.mts';
import type { DepTable } from '../../core/dataEngine/dataModel/computedDeps.mts';

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const quoted = (keys: string[]): string => keys.map((k) => `"${k}"`).join(', ');

function tableErrors(table: Record<string, unknown>, where: string): string[] {
    if (table.source !== undefined && table.source !== null) return [];
    if (!Array.isArray(table.fields)) return [];
    const dep = table as unknown as DepTable;
    const name = typeof table.key === 'string' ? table.key : where;
    const errors: string[] = [];
    for (const miss of missingReads(dep)) {
        const readers = `the stored computed field${miss.readers.length > 1 ? 's' : ''} ${quoted(miss.readers)} read${miss.readers.length > 1 ? '' : 's'} it`;
        errors.push(miss.why === 'unknown'
            ? `${where}: "${miss.name}" is not a column of "${name}", but ${readers}. Keep the field, or change or remove ${quoted(miss.readers)} in the same save.`
            : `${where}: "${miss.name}" has no column (a lookup, rollup, many relation or read-time computed field), but ${readers}. A stored computed field reads only stored columns of "${name}".`);
    }
    const circle = findCycle(dep);
    if (circle) errors.push(`${where}: stored computed fields read each other in a circle: ${circle.join(' → ')}`);
    return errors;
}

/** Every finding about what stored computed fields read, for a whole model. */
export function storedComputedErrors(model: { tables?: unknown }): string[] {
    const tables = Array.isArray(model.tables) ? model.tables : [];
    const errors: string[] = [];
    tables.forEach((table, ti) => {
        if (isObj(table)) errors.push(...tableErrors(table, `tables[${ti}]`));
    });
    return errors;
}
