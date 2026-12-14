/**
 * The test data of an app: the rows its tests start from, per table, and the personas a test acts
 * as (./personas.mts), in sets (one set, `default`, unless a writer names another). Stored outside
 * the definition (stores/studioApp/testFixtures.mts), carried as an app part (../appParts.mts),
 * and put into the app's test twin (./twin.mts), never into the app itself.
 *
 * A row is { <field key>: value, $key?, $by? }:
 *   $key   a name for the row (letters, digits, `_`, `-`), unique in its table: a test reads it
 *          back as rows.<table>.<key> and points at it with { "$ref": "<table>.<key>" }
 *   $by    'persona:<key>': the persona that made the row (its `created_by`), for "own rows" rules
 *   value  as the field takes it; a relation field takes { "$ref": "<table>.<key>" }; a date or
 *          a time may be relative to the day of the test: @today, @today+3d, @today-2w,
 *          @today+1m, @today-1y, @monthEnd, @now, @now-2h, @now+30min. They are resolved with the
 *          date of the database (in the app's time zone) every time the twin is seeded, so a
 *          test that says @today+3d still holds a month later.
 *
 * Rules, each refused with a sentence: a table and a field the data model has (a computed,
 * autonumber, lookup or rollup field is never given), at most STUDIO_APP_TEST_FIXTURE_ROWS rows
 * per app over every set and table (20000, 0 = no limit), and no `count` or `items` as a key (a
 * test reads those of a table).
 *
 * Test data is synthetic: the AI writes it from the data model alone (app_propose_test_data) and
 * never reads a row of the app. A person can still type a real value, so the erase of a person
 * reaches the test data, the tests and what their runs kept (./testErase.mts).
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import type { FixtureRow } from '../../stores/studioApp/testFixtures.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { canonicalJson } = nodeRequire('../../utils/stableJson') as { canonicalJson: (v: unknown) => string };

export type Obj = Record<string, unknown>;
export type Row = Obj;
export type TableRef = { id: string; key: string; name: string; fields: Obj[] };
/** A refusal: the English sentence, and the key and values the editor shows in the person's language. */
export type Problem = { error: string; key?: string; values?: Record<string, string | number>; status?: number };

export const DEFAULT_SET = 'default';
export const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;
const SET_RE = /^[A-Za-z0-9_-]{1,40}$/;
/** Keys a table's rows are read by in a test besides their own: never a row's $key. */
export const RESERVED_KEYS: readonly string[] = Object.freeze(['count', 'items']);
/** Field types a row never gives: the database or the server fills them. */
export const DERIVED_TYPES: readonly string[] = Object.freeze(['computed', 'autonumber', 'lookup', 'rollup']);
const MAX_VALUE_BYTES = 64 * 1024;

export const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** STUDIO_APP_TEST_FIXTURE_ROWS: rows of test data per app (default 20000, 0 = no limit). */
export function fixtureRowsMax(): number {
    return envInt('STUDIO_APP_TEST_FIXTURE_ROWS', 20000, { min: 0 });
}

/** STUDIO_APP_TEST_FIXTURE_PART_BYTES: the size of one table's test data, as stored (default 32 MiB, 0 = no limit). */
export function fixturePartBytesMax(): number {
    return envInt('STUDIO_APP_TEST_FIXTURE_PART_BYTES', 32 * 1024 * 1024, { min: 0 });
}

/** The refusal of one table's rows above the size of a part, or null. */
export function partBytesProblem(table: string, rows: unknown[], max = fixturePartBytesMax()): Problem | null {
    if (!max) return null;
    const bytes = Buffer.byteLength(JSON.stringify(rows));
    if (bytes <= max) return null;
    return {
        error: `The test data of ${table} is ${bytes} bytes; one table holds at most ${max} (STUDIO_APP_TEST_FIXTURE_PART_BYTES). Keep fewer or shorter rows, or ask the administrator to raise the limit.`,
        key: 'studio_tests.err_data_part_bytes', values: { table, bytes, max, env: 'STUDIO_APP_TEST_FIXTURE_PART_BYTES' }, status: 413,
    };
}

// ── The data model ──────────────────────────────────────────────────────────

/** The tables of a data model, with their fields. */
export function tablesOf(model: unknown): TableRef[] {
    const tables = isObject(model) && Array.isArray(model.tables) ? model.tables : [];
    return tables.filter(isObject).map((t) => ({
        id: str(t.id), key: str(t.key), name: str(t.name) || str(t.key),
        fields: (Array.isArray(t.fields) ? t.fields : []).filter(isObject),
    })).filter((t) => t.id && t.key);
}

/** The table a test names: by its id, its key or its name (in that order). */
export function findTable(model: unknown, ref: unknown): TableRef | null {
    const want = str(ref);
    if (!want) return null;
    const tables = tablesOf(model);
    return tables.find((t) => t.id === want) ?? tables.find((t) => t.key === want) ?? tables.find((t) => t.name === want) ?? null;
}

function fieldOf(table: TableRef, key: string): Obj | null {
    return table.fields.find((f) => f.key === key) ?? table.fields.find((f) => f.id === key) ?? null;
}

// ── Relative dates ──────────────────────────────────────────────────────────

/** The day and the moment the data is seeded on: the database's (the app's zone). */
export type Clock = { today: string; now: string };

const REL_RE = /^@(today|now|monthEnd)(?:([+-])(\d{1,4})(min|d|w|m|y|h))?$/;

function addDays(day: string, n: number): string {
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
}

function addMonths(day: string, n: number): string {
    const [y, m, dd] = day.split('-').map(Number);
    const total = y * 12 + (m - 1) + n;
    const year = Math.floor(total / 12);
    const month = total % 12;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    return `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`;
}

function monthEnd(day: string): string {
    const [y, m] = day.split('-').map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

const NOW_STEPS: Record<string, number> = { '': 0, min: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };
const DAY_STEPS: Record<string, (day: string, n: number) => string> = {
    '': (day) => day, d: addDays, w: (day, n) => addDays(day, 7 * n), m: addMonths, y: (day, n) => addMonths(day, 12 * n),
};

/** A relative date or time resolved against `clock`, or the value itself when it is none. */
export function resolveRelative(value: unknown, clock: Clock): unknown {
    if (typeof value !== 'string' || value[0] !== '@') return value;
    const m = REL_RE.exec(value.trim());
    if (!m) return value;
    const [, base, sign, amount, unit = ''] = m;
    const n = amount ? Number(amount) * (sign === '-' ? -1 : 1) : 0;
    if (base === 'now') return Object.hasOwn(NOW_STEPS, unit) ? new Date(Date.parse(clock.now) + n * NOW_STEPS[unit]).toISOString() : value;
    const start = base === 'monthEnd' ? monthEnd(clock.today) : clock.today;
    return Object.hasOwn(DAY_STEPS, unit) ? DAY_STEPS[unit](start, n) : value;
}

/** Every relative value in a row (or a list of them, or an expectation value), resolved. */
export function resolveDeep(value: unknown, clock: Clock): unknown {
    if (Array.isArray(value)) return value.map((v) => resolveDeep(v, clock));
    if (isObject(value)) {
        if (Object.hasOwn(value, '$ref')) return value;
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveDeep(v, clock)]));
    }
    return resolveRelative(value, clock);
}

// ── Checking rows ───────────────────────────────────────────────────────────

/** A `{ $ref: "<table>.<key>" }`, as table and key, or null. */
export function readRef(v: unknown): { table: string; key: string } | null {
    if (!isObject(v) || typeof v.$ref !== 'string') return null;
    const at = v.$ref.lastIndexOf('.');
    if (at <= 0) return null;
    const key = v.$ref.slice(at + 1);
    return KEY_RE.test(key) ? { table: v.$ref.slice(0, at), key } : null;
}

const problem = (error: string, key: string, values: Record<string, string | number> = {}): Problem => ({ error, key: `studio_tests.${key}`, values });

/** One row of `table`, checked: its fields, its key, its author, its values. */
type RowCtx = { model: unknown; table: TableRef; where: string; n: number; seen: Set<string> };

/** The row's own name ($key), checked; null when it is fine. */
function keyProblem(c: RowCtx, v: unknown): Problem | null {
    if (typeof v !== 'string' || !KEY_RE.test(v) || RESERVED_KEYS.includes(v)) return problem(`${c.where}: its name "${String(v).slice(0, 40)}" may hold letters, digits, - and _ (at most 40), and is not count or items.`, 'err_data_key', { table: c.table.name, n: c.n });
    if (c.seen.has(v)) return problem(`${c.where}: the name "${v}" is used twice in this table.`, 'err_data_key_twice', { table: c.table.name, key: v });
    c.seen.add(v);
    return null;
}

/** One field and its value, checked; the field's key, or the problem. */
function fieldProblem(c: RowCtx, k: string, v: unknown): { key: string } | { problem: Problem } {
    const field = fieldOf(c.table, k);
    if (!field) return { problem: problem(`${c.where}: the table has no field "${k.slice(0, 60)}".`, 'err_data_field', { table: c.table.name, field: k.slice(0, 60) }) };
    const name = str(field.name) || k;
    if (DERIVED_TYPES.includes(str(field.type))) return { problem: problem(`${c.where}: "${name}" is filled in by the app itself and is not given.`, 'err_data_derived', { table: c.table.name, field: name }) };
    if ((JSON.stringify(v) ?? '').length > MAX_VALUE_BYTES) return { problem: problem(`${c.where}: the value of "${name}" is larger than 64 KB.`, 'err_data_value', { table: c.table.name, field: name }) };
    const ref = readRef(v);
    if (ref && !findTable(c.model, ref.table)) return { problem: problem(`${c.where}: "${name}" points at a table the app does not have.`, 'err_data_ref', { table: c.table.name, field: name }) };
    return { key: str(field.key) || k };
}

function checkRow(model: unknown, table: TableRef, raw: unknown, i: number, seen: Set<string>): { row: Row } | { problem: Problem } {
    const c: RowCtx = { model, table, where: `${table.name} row ${i + 1}`, n: i + 1, seen };
    if (!isObject(raw)) return { problem: problem(`${c.where} is not a row of fields and values.`, 'err_data_row', { table: table.name, n: c.n }) };
    const out: Row = {};
    for (const [k, v] of Object.entries(raw)) {
        if (k === '$key') {
            const p = keyProblem(c, v);
            if (p) return { problem: p };
            out.$key = v;
        } else if (k === '$by') {
            if (typeof v !== 'string' || !/^persona:[A-Za-z0-9_-]{1,40}$/.test(v)) return { problem: problem(`${c.where}: who made the row is a persona ("persona:<name>").`, 'err_data_by', { table: table.name, n: c.n }) };
            out.$by = v;
        } else {
            const f = fieldProblem(c, k, v);
            if ('problem' in f) return f;
            out[f.key] = v;
        }
    }
    return { row: out };
}

/** The rows of one table, checked against the data model. */
export function checkRows(model: unknown, tableRef: unknown, raw: unknown): { table: TableRef; rows: Row[] } | Problem {
    const table = findTable(model, tableRef);
    if (!table) return problem(`The app has no table "${str(tableRef).slice(0, 60)}".`, 'err_data_table', { table: str(tableRef).slice(0, 60) });
    if (!Array.isArray(raw)) return problem(`The rows of ${table.name} are a list.`, 'err_data_rows', { table: table.name });
    const seen = new Set<string>();
    const rows: Row[] = [];
    for (let i = 0; i < raw.length; i += 1) {
        const checked = checkRow(model, table, raw[i], i, seen);
        if ('problem' in checked) return checked.problem;
        rows.push(checked.row);
    }
    return { table, rows };
}

/**
 * The first relation of a set's rows (by table id) that cannot be put in the test copy: a value
 * that is not `{ "$ref": "<table>.<name>" }`, or a name no row of that table has. Null when all fit.
 */
export function refProblem(model: unknown, rowsByTable: Record<string, Row[]>): Problem | null {
    const named = (t: TableRef): Set<string> => new Set((rowsByTable[t.id] ?? []).map((r) => r.$key).filter((k): k is string => typeof k === 'string'));
    for (const t of tablesOf(model)) {
        const relations = t.fields.filter((f) => f.type === 'relation');
        for (const [i, row] of (rowsByTable[t.id] ?? []).entries()) {
            for (const f of relations) {
                const v = row[str(f.key)];
                if (v === null || v === undefined || v === '') continue;
                const name = str(f.name) || str(f.key);
                const ref = readRef(v);
                if (!ref) return problem(`${t.name} row ${i + 1}: "${name}" points at a row of the test data with { "$ref": "<table>.<row name>" }.`, 'err_data_ref_plain', { table: t.name, n: i + 1, field: name });
                const target = findTable(model, ref.table);
                if (!target || !named(target).has(ref.key)) return problem(`A row of ${t.name} points at "${ref.table}.${ref.key}" in "${name}", and the test data has no such row.`, 'err_data_ref_missing', { table: t.name, field: name, ref: `${ref.table}.${ref.key}` });
            }
        }
    }
    return null;
}

/** A set's name, or the refusal. */
export function readSet(raw: unknown): string | Problem {
    if (raw === undefined || raw === null || raw === '') return DEFAULT_SET;
    if (typeof raw !== 'string' || !SET_RE.test(raw)) return problem('A set of test data is named with letters, digits, - and _ (at most 40).', 'err_data_set');
    return raw;
}

/** The refusal of a write that would bring the app above the row limit, or null. */
export function capProblem(total: number, max = fixtureRowsMax()): Problem | null {
    if (!max || total <= max) return null;
    return {
        error: `This would make ${total} rows of test data; an app has at most ${max} (STUDIO_APP_TEST_FIXTURE_ROWS). Keep fewer rows, or ask the administrator to raise the limit.`,
        key: 'studio_tests.err_data_cap', values: { total, max, env: 'STUDIO_APP_TEST_FIXTURE_ROWS' }, status: 413,
    };
}

// ── The test data of an app, as one value ──────────────────────────────────

export type TestData = { set: string; tables: Record<string, Row[]>; personas: Obj[]; updatedAt: string | null };

/** The parts of one set as one value: rows by table id, and the personas. */
export function testDataOf(parts: FixtureRow[], set = DEFAULT_SET): TestData {
    const out: TestData = { set, tables: {}, personas: [], updatedAt: null };
    for (const p of parts.filter((x) => x.setKey === set)) {
        if (p.part === 'personas') out.personas = p.data.filter(isObject);
        else out.tables[p.tableId] = p.data.filter(isObject);
        if (p.updatedAt && (!out.updatedAt || p.updatedAt > out.updatedAt)) out.updatedAt = p.updatedAt;
    }
    return out;
}

/** What the twin's seed depends on: the rows and personas of the set, and the day they are resolved on. */
export function seedHashOf(data: TestData, modelHash: string, clock: Clock): string {
    return createHash('sha256').update(canonicalJson({ tables: data.tables, personas: data.personas, modelHash, today: clock.today })).digest('hex').slice(0, 32);
}

/** One hash over every set of the app's test data (the fingerprint of a check, ./fingerprint.mts); null without any. */
export function testDataHashOf(parts: FixtureRow[]): string | null {
    if (!parts.length) return null;
    const value = parts.map((p) => ({ set: p.setKey, part: p.part, table: p.tableId, data: p.data }));
    return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
