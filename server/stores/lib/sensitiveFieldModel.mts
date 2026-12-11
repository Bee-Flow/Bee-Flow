/**
 * The model side of sensitive columns, without the query compiler: what a sensitive field is, the name of its
 * blind-index column, the placeholder the compiler binds (SensitiveParam), the normalisation of an indexed value and
 * the model helpers a save runs (which fields switched, carrying `blindIndex`). The compiler and DDL half is
 * core/dataEngine/sensitiveFields.mts, which re-exports this; stores import it from here.
 */

export interface SensitiveField {
    id?: string | null;
    key?: string;
    type?: string;
    sensitive?: boolean;
    blindIndex?: boolean;
    unique?: boolean;
    computed?: { expr?: unknown; [k: string]: unknown } | null;
}

/** The field types whose values are text in both dialects, so a sealed value fits the same column. */
export const SENSITIVE_TYPES: readonly string[] = Object.freeze(['text', 'richtext', 'select', 'multiselect', 'json']);
/** How many key versions an exact filter looks under (the active one first). */
export const INDEX_SLOTS = 4;
const SIBLING_PREFIX = '__bi_';

export function isSensitive(field: SensitiveField | null | undefined): boolean {
    return !!field && field.sensitive === true;
}

/** Has this field a blind-index column (it is sensitive now, or was, and a conversion may still be running)? */
export function hasBlindIndex(field: SensitiveField | null | undefined): boolean {
    return !!field && (field.sensitive === true || field.blindIndex === true) && typeof field.id === 'string' && !!field.id;
}

/** The blind-index column of a field. Starts with `__`, which no field key can (KEY_RE), so it never collides. */
export function blindIndexColumn(field: SensitiveField): string {
    return SIBLING_PREFIX + String(field.id);
}

export function isBlindIndexColumn(name: string): boolean {
    return name.startsWith(SIBLING_PREFIX);
}

/** A value the engine wrapper seals (`seal`) or indexes (`index`, under key version `slot`) before the statement runs. */
export class SensitiveParam {
    readonly kind: 'seal' | 'index';
    readonly field: string;
    readonly value: string;
    readonly slot: number;
    constructor(kind: 'seal' | 'index', field: string, value: string, slot = 0) {
        this.kind = kind;
        this.field = field;
        this.value = value;
        this.slot = slot;
    }
    toJSON(): never {
        throw new Error(`the sensitive field "${this.field}" reached the database without being sealed`);
    }
    toString(): never {
        return this.toJSON();
    }
}

export function isSensitiveParam(value: unknown): value is SensitiveParam {
    return value instanceof SensitiveParam;
}

/** The text a value is indexed as: exact filters compare after this. */
export function normaliseForIndex(value: unknown): string {
    return String(value).normalize('NFC').trim().toLowerCase();
}

/**
 * The columns and values one written field becomes. `coerced` is the value as the compiler would bind it in clear
 * (coerceValue). A sensitive field: the sealed value and its index. A field that was sensitive: the value in clear and
 * its stale index cleared. Any other field: itself.
 */

type ModelTable = { id?: unknown; key?: unknown; fields?: unknown };
type Model = { tables?: unknown };

function tablesOf(model: Model | null | undefined): ModelTable[] {
    return Array.isArray(model?.tables) ? (model.tables as ModelTable[]).filter((t) => !!t && typeof t === 'object') : [];
}
function fieldsOf(table: ModelTable | undefined): SensitiveField[] {
    return Array.isArray(table?.fields) ? (table.fields as SensitiveField[]).filter((f) => !!f && typeof f === 'object') : [];
}

/** `carryBlindIndex` over a whole model (matched by table and field id): what a save stores. */
export function carryModelBlindIndexes<M extends Model>(before: Model | null | undefined, next: M): M {
    const oldTables = new Map(tablesOf(before).map((t) => [t.id, t]));
    if (!Array.isArray(next?.tables)) return next;
    const tables = (next.tables as ModelTable[]).map((t) => {
        if (!t || typeof t !== 'object' || !Array.isArray(t.fields)) return t;
        const oldFields = new Map(fieldsOf(oldTables.get(t.id)).map((f) => [f.id, f]));
        return { ...t, fields: (t.fields as SensitiveField[]).map((f) => (f && typeof f === 'object' ? carryBlindIndex(f, oldFields.get(f.id)) : f)) };
    });
    return { ...next, tables };
}

/** A field whose sensitivity a save switched: the rows of its table have to be converted. */
export interface SensitiveSwitch { tableId: string; tableKey: string; fieldId: string; fieldKey: string; on: boolean }

/** The fields a save switched on or off (a field new in this save has no rows to convert). */
export function sensitiveSwitches(before: Model | null | undefined, next: Model | null | undefined): SensitiveSwitch[] {
    const oldTables = new Map(tablesOf(before).map((t) => [t.id, t]));
    const out: SensitiveSwitch[] = [];
    for (const t of tablesOf(next)) {
        // A linked table's rows live in its datatable, which converts them itself.
        if ((t as { source?: unknown }).source) continue;
        const oldFields = new Map(fieldsOf(oldTables.get(t.id)).map((f) => [f.id, f]));
        for (const f of fieldsOf(t)) {
            const was = oldFields.get(f.id);
            if (!was || isSensitive(was) === isSensitive(f) || typeof f.id !== 'string') continue;
            out.push({ tableId: String(t.id), tableKey: String(t.key), fieldId: f.id, fieldKey: String(f.key), on: isSensitive(f) });
        }
    }
    return out;
}

/** Carry `blindIndex` from the stored field to the saved one: the column outlives switching sensitivity off. */
export function carryBlindIndex<T extends SensitiveField>(next: T, before: SensitiveField | null | undefined): T {
    if (next.sensitive === true) return { ...next, blindIndex: true };
    if (before && (before.sensitive === true || before.blindIndex === true) && before.id === next.id) return { ...next, blindIndex: true };
    return next;
}

/**
 * Does a computed expression read the column `key`? String literals are
 * stripped first; an over-approximation only costs an extra recompute.
 */
export function exprMentions(expr: unknown, key: string): boolean {
    if (typeof expr !== 'string' || !key) return false;
    const stripped = expr.replace(/'(?:[^']|'')*'/g, "''");
    // The key as a whole word: no letter, digit or underscore on either side (a quote counts as a side).
    for (let i = stripped.indexOf(key); i !== -1; i = stripped.indexOf(key, i + 1)) {
        if (!isWordChar(stripped[i - 1]) && !isWordChar(stripped[i + key.length])) return true;
    }
    return false;
}

function isWordChar(c: string | undefined): boolean {
    return c !== undefined && ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c === '_');
}
