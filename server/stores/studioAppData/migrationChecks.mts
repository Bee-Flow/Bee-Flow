/**
 * The pre-check of a data model change against the rows an app holds (the dry run,
 * ./migrationPreview.mts previewAgainst): per field, how many rows would break a rule the change
 * adds or tightens, and how many values a removal moves into a restore point.
 *
 *   not_null  a field becomes required: rows whose value is empty
 *   unique    a field becomes unique: rows that share a value with another row
 *   check     a field's validation changes (min/max, minLength/maxLength, enforceOptions): rows
 *             whose value breaks it. A `pattern` is a user's regular expression the database
 *             cannot run the same way, so it is not counted (the entry says so).
 *   drop      a column or table goes: rows with a value (on Postgres they go into a restore point
 *             first; on SQLite they go for good, and the summary says which)
 *
 * Counts only: no value is read back, so the answer is safe for the AI builder and the dialog alike.
 * Only physical tables that exist before the change are counted, through the columns they have now.
 */

type Obj = Record<string, unknown>;
type Field = Obj & { id: string; key: string; type?: string; required?: boolean; unique?: boolean; validation?: unknown; options?: unknown; default?: unknown };
type Table = Obj & { id: string; key: string; fields: Field[]; source?: unknown };

export type CheckKind = 'not_null' | 'unique' | 'check' | 'drop';
export interface ConstraintEntry {
    kind: CheckKind;
    tableId: string; table: string; fieldId: string | null; field: string | null;
    /** How many rows break the rule (drop: how many rows have a value); null when it could not be counted. */
    rows: number | null;
    /** check: the rules counted. */
    rules?: string[];
    note?: string;
}

export type CountQuery = (sql: string) => Promise<number | null>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const q = (name: string): string => `"${String(name).replace(/"/g, '""')}"`;
const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

function tablesOf(model: unknown): Table[] {
    const list = isObj(model) && Array.isArray(model.tables) ? model.tables : [];
    return list.filter((t): t is Table => isObj(t) && typeof t.id === 'string' && typeof t.key === 'string')
        .map((t) => ({ ...t, fields: (Array.isArray(t.fields) ? t.fields : []).filter((f): f is Field => isObj(f) && typeof f.id === 'string' && typeof f.key === 'string') }));
}

const physical = (t: Table): boolean => t.source === undefined || t.source === null;
/**
 * A field with a column of its own: not computed, not a lookup, rollup or many relation (the rule of
 * core/dataEngine/dataModel/ddl.js isAlterPhysical, read here without a store-to-core require). A
 * miss costs nothing: each count is its own read, and one the database refuses stays empty.
 */
const COLUMNLESS = new Set(['computed', 'lookup', 'rollup']);
const hasColumn = (f: Field): boolean => !COLUMNLESS.has(String(f.type)) && !(f.type === 'relation' && isObj(f.relation) && f.relation.many === true);
const rulesOf = (f: Field | undefined): Obj => (f && isObj(f.validation) ? f.validation : {});
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

function optionValues(f: Field): string[] {
    return (Array.isArray(f.options) ? f.options : []).map((o) => String(isObj(o) ? (o.value ?? o.label ?? '') : o));
}

/** The predicate of a row that breaks the new validation, over the column as it is now; the rules it covers. */
function breakPredicate(f: Field, col: string): { where: string; rules: string[] } | null {
    const v = rulesOf(f);
    const parts: string[] = [];
    const rules: string[] = [];
    if (f.type === 'number') {
        if (isNum(v.min)) { parts.push(`${col} < ${v.min}`); rules.push('min'); }
        if (isNum(v.max)) { parts.push(`${col} > ${v.max}`); rules.push('max'); }
    } else if (f.type === 'text') {
        if (isCount(v.minLength)) { parts.push(`LENGTH(${col}) < ${v.minLength}`); rules.push('minLength'); }
        if (isCount(v.maxLength)) { parts.push(`LENGTH(${col}) > ${v.maxLength}`); rules.push('maxLength'); }
    } else if (f.type === 'select' && v.enforceOptions === true) {
        const opts = optionValues(f);
        parts.push(opts.length ? `CAST(${col} AS TEXT) NOT IN (${opts.map(lit).join(', ')})` : 'TRUE');
        rules.push('enforceOptions');
    }
    if (!parts.length) return null;
    return { where: `${col} IS NOT NULL AND CAST(${col} AS TEXT) <> '' AND (${parts.join(' OR ')})`, rules };
}

const changed = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);

type Planned = { entry: ConstraintEntry; sql: string | null };

/** One field of a table that exists before the change: the new field, the old one (none: added), and where to count. */
type FieldPair = { ref: string; col: string | null; nf: Field; of: Field | undefined; base: Pick<ConstraintEntry, 'tableId' | 'table' | 'fieldId' | 'field'> };

function notNullCheck({ ref, col, nf, of, base }: FieldPair): Planned | null {
    if (nf.required !== true || of?.required === true || nf.default !== undefined) return null;
    return { entry: { kind: 'not_null', ...base, rows: null }, sql: col ? `SELECT COUNT(*) AS n FROM ${ref} WHERE ${col} IS NULL OR CAST(${col} AS TEXT) = ''` : `SELECT COUNT(*) AS n FROM ${ref}` };
}

function uniqueCheck({ ref, col, nf, of, base }: FieldPair): Planned | null {
    if (nf.unique !== true || of?.unique === true || !col) return null;
    return {
        entry: { kind: 'unique', ...base, rows: null },
        sql: `SELECT COALESCE(SUM(c), 0) AS n FROM (SELECT COUNT(*) AS c FROM ${ref} WHERE ${col} IS NOT NULL AND CAST(${col} AS TEXT) <> '' GROUP BY ${col} HAVING COUNT(*) > 1) d`,
    };
}

const PATTERN_NOTE = 'the pattern is not counted';

function ruleCheck({ ref, col, nf, of, base }: FieldPair): Planned | null {
    if (!col || !changed(rulesOf(nf), rulesOf(of))) return null;
    const pred = breakPredicate(nf, col);
    const pattern = typeof rulesOf(nf).pattern === 'string' && rulesOf(nf).pattern !== rulesOf(of).pattern;
    const note = pattern ? { note: PATTERN_NOTE } : {};
    if (pred) return { entry: { kind: 'check', ...base, rows: null, rules: pred.rules, ...note }, sql: `SELECT COUNT(*) AS n FROM ${ref} WHERE ${pred.where}` };
    return pattern ? { entry: { kind: 'check', ...base, rows: null, rules: ['pattern'], ...note }, sql: null } : null;
}

function fieldChecks(oldT: Table, newT: Table, nf: Field, of: Field | undefined): Planned[] {
    const pair: FieldPair = { ref: q(oldT.key), col: of ? q(of.key) : null, nf, of, base: { tableId: newT.id, table: newT.key, fieldId: nf.id, field: nf.key } };
    return [notNullCheck(pair), uniqueCheck(pair), ruleCheck(pair)].filter((p): p is Planned => p !== null);
}

/** Every check of the change from `current` to `next`, with the statement that counts it. */
export function plannedChecks(current: unknown, next: unknown): Planned[] {
    const after = new Map(tablesOf(next).map((t) => [t.id, t]));
    const out: Planned[] = [];
    for (const oldT of tablesOf(current).filter(physical)) {
        const newT = after.get(oldT.id);
        if (!newT) {
            out.push({ entry: { kind: 'drop', tableId: oldT.id, table: oldT.key, fieldId: null, field: null, rows: null }, sql: `SELECT COUNT(*) AS n FROM ${q(oldT.key)}` });
            continue;
        }
        if (!physical(newT)) continue;
        const oldFields = new Map(oldT.fields.map((f) => [f.id, f]));
        for (const nf of newT.fields.filter(hasColumn)) out.push(...fieldChecks(oldT, newT, nf, oldFields.get(nf.id)));
        const kept = new Set(newT.fields.map((f) => f.id));
        for (const of of oldT.fields.filter((f) => hasColumn(f) && !kept.has(f.id))) {
            out.push({
                entry: { kind: 'drop', tableId: oldT.id, table: newT.key, fieldId: of.id, field: of.key, rows: null },
                sql: `SELECT COUNT(*) AS n FROM ${q(oldT.key)} WHERE ${q(of.key)} IS NOT NULL`,
            });
        }
    }
    return out;
}

/** The counted checks of a change. A statement the database refuses (a column it lacks) leaves the count null. */
export async function countChecks(current: unknown, next: unknown, count: CountQuery): Promise<ConstraintEntry[]> {
    const out: ConstraintEntry[] = [];
    for (const p of plannedChecks(current, next)) {
        let rows: number | null = null;
        if (p.sql) {
            try { rows = await count(p.sql); } catch { rows = null; }
        }
        out.push({ ...p.entry, rows });
    }
    return out;
}

/**
 * The summary bits of the checks: counts and names only. `restorePoints`: whether the engine keeps
 * removed values in a restore point (Postgres; on SQLite a removal is for good).
 */
export function checkSummary(entries: readonly ConstraintEntry[], restorePoints = true): string[] {
    const bits: string[] = [];
    for (const e of entries) {
        const where = e.field ? `${e.table}.${e.field}` : e.table;
        if (e.rows === null) {
            if (e.note) bits.push(`${where}: ${e.note}`);
            continue;
        }
        if (e.kind === 'drop') bits.push(`${where}: ${e.rows} row(s) with a value ${restorePoints ? 'go into a restore point' : 'are removed for good (this server cannot put them back)'}`);
        else if (e.rows > 0 && e.kind === 'not_null') bits.push(`${where} required: ${e.rows} row(s) empty`);
        else if (e.rows > 0 && e.kind === 'unique') bits.push(`${where} unique: ${e.rows} row(s) share a value`);
        else if (e.rows > 0) bits.push(`${where} ${(e.rules ?? []).join('/')}: ${e.rows} row(s) break the rule`);
    }
    return bits;
}

/** The report of a dry run with its checks counted and named in the summary. */
export async function withChecks<R extends { summary: string; constraints?: ConstraintEntry[] }>(report: R, current: unknown, next: unknown, count: CountQuery, restorePoints = true): Promise<R> {
    report.constraints = await countChecks(current, next, count);
    const bits = checkSummary(report.constraints, restorePoints);
    if (bits.length) report.summary = `${report.summary}${report.summary.includes(' — ') ? '; ' : ' — '}${bits.join('; ')}`;
    return report;
}
