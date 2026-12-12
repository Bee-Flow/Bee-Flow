/**
 * Edge rows of a table, from its field types alone (never from a row of the app): the values that
 * break apps. Pure. Per field type:
 *   text, richtext  empty, a long text, letters with diacritics, the same value in two rows
 *   number          0, a negative number, a fraction, a very large number
 *   date            month end, a leap day, the days the clocks change, today
 *   datetime        the hour the clocks skip in spring and the hour they repeat in autumn
 *   bool            yes, no, empty
 *   select          each choice, and empty
 *   multiselect     none, every choice
 *   json            an empty object, a nested one
 * A required field never gets empty; a unique field never gets a value twice. Fields the app fills
 * itself (computed, autonumber, lookup, rollup), relations, people and files are left out: a row of
 * test data names those by hand. Rows are named edge1, edge2, ... ($key), so a test can point at one.
 */

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

const LONG_TEXT = 'Lorem ipsum dolor sit amet, '.repeat(36).trim();
const DIACRITICS = 'Zoë Ñúñez-Øster, Ærøskøbing';

/** The values of a choice field, whether its options are texts or { value, label }. */
function optionValues(field: Obj): unknown[] {
    const options = Array.isArray(field.options) ? field.options : [];
    return options.map((o) => (isObject(o) ? o.value ?? o.label : o)).filter((v) => v !== undefined && v !== null && v !== '');
}

/** The edge values of one field, in order; null where the field takes none. */
export function edgeValues(field: Obj): unknown[] | null {
    const type = String(field.type ?? 'text');
    switch (type) {
        case 'text': case 'richtext': return [null, '', LONG_TEXT, DIACRITICS, 'ABC-123', 'ABC-123'];
        case 'number': return [0, -1, 0.5, -999999.99, 999999999999, null];
        case 'date': return ['@monthEnd', '2028-02-29', '2026-03-29', '2026-10-25', '@today', null];
        case 'datetime': return ['2026-03-29T02:30:00', '2026-10-25T02:30:00', '@now', null];
        case 'bool': return [true, false, null];
        case 'select': { const o = optionValues(field); return o.length ? [...o, null] : [null]; }
        case 'multiselect': { const o = optionValues(field); return [[], o, null]; }
        case 'json': return [{}, { nested: { list: [1, 2, 3], empty: null } }, null];
        default: return null;
    }
}

const isEmpty = (v: unknown): boolean => v === null || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * The edge rows of a table: one row per edge, each field taking its next edge value. A required
 * field skips the empty ones; a unique field gets each value once and is left empty (or, when it
 * is required too, given a numbered text) beyond them.
 */
type Column = { key: string; values: unknown[]; unique: boolean; required: boolean; type: string };

/** The edge values of one field as a column, or null when the field takes none. */
function columnOf(f: Obj): Column | null {
    const key = typeof f.key === 'string' ? f.key : '';
    const values = key ? edgeValues(f) : null;
    if (!key || !values) return null;
    const required = f.required === true;
    const unique = f.unique === true;
    let list = required ? values.filter((v) => !isEmpty(v)) : values;
    if (unique) list = list.filter((v, i) => list.findIndex((x) => JSON.stringify(x) === JSON.stringify(v)) === i);
    return list.length ? { key, values: list, unique, required, type: String(f.type ?? 'text') } : null;
}

/** The value of a column in row `i`: its own edge, or beyond them a repeat (a unique one: a numbered value, or none). */
function valueAt(c: Column, i: number): { value: unknown } | null {
    if (i < c.values.length) return { value: c.values[i] };
    if (!c.unique) return { value: c.values[i % c.values.length] };
    return c.required ? { value: c.type === 'number' ? 1000 + i : `edge ${i + 1}` } : null;
}

export function edgeRowsFor(table: unknown, max = 20): Obj[] {
    const fields = isObject(table) && Array.isArray(table.fields) ? table.fields.filter(isObject) : [];
    const columns = fields.map(columnOf).filter((c): c is Column => !!c);
    if (!columns.length) return [];
    const count = Math.min(max, Math.max(...columns.map((c) => c.values.length)));
    const rows: Obj[] = [];
    for (let i = 0; i < count; i += 1) {
        const row: Obj = { $key: `edge${i + 1}` };
        for (const c of columns) {
            const v = valueAt(c, i);
            if (v) row[c.key] = v.value;
        }
        rows.push(row);
    }
    return rows;
}
