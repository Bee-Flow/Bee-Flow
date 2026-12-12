/**
 * The data model of an app as the assistant reads it in the Data area: a compact digest with short
 * handles, part of the cached front of every data turn (dataTurn.mts).
 *
 *   t1 Invoices [tbl_ab12 · invoices] · model · ~8.4k rows · 7 steps · from t5
 *      c1 invoice_no:text key · c2 invoice_date:date · c3 customer:relation→t2 · c5 email:text P
 *   l1 t1.c3 → t2
 *   m1 Revenue [revenue] · sum t1.c7 · date t1.c2
 *
 * Handles: t = table, t1.c3 = its third column, l = a link (a relation field), m = a measure. They
 * follow the order of the model, so they stay the same between turns; the real id and key follow
 * each table and measure once, because the tools take those.
 *
 * STABLE BYTES. The digest is a pure function of the model and rounded row counts: no time, no
 * freshness, no run state. A refresh that moves a row count by a little leaves it byte-identical
 * (two significant digits), so a provider's prompt cache keeps hitting; a new column, table, link
 * or measure changes it.
 *
 * PRIVACY. Names, types and counts only. No value of any row, no filter value and no formula of a
 * step ever goes in. A column that holds a person's value, or carries one by its lineage
 * (personalKeys.mts personalFieldsOf), is marked P: the model sees its name, kind and counts only.
 *
 * SIZE. At most DIGEST_MAX_CHARS (about 800 tokens). A model too large for that keeps one line per
 * table and says how to read the columns of one (app_get_data_model { view: "object" }).
 */

import { isModelTable, isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { personalFieldsOf } from '../warehouse/personalKeys.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObject) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** About 800 tokens at four characters per token. */
export const DIGEST_MAX_CHARS = 3_200;

/** The legend the digest opens with. */
export const DIGEST_HEAD = 'DATA MODEL (t1 = a table, t1.c3 its third column, l1 a link, m1 a measure; P = personal: name, kind and counts only)';

/** The handles of one model: table id → t<n>, table id + field key → c<n>, measure id or key → m<n>. */
export interface Handles {
    table: Map<string, string>;
    column: Map<string, string>;
    measure: Map<string, string>;
}

const colKey = (tableId: string, fieldKey: string): string => `${tableId}\u0000${fieldKey}`;

/** The tables of the model, in its own order. */
export function tablesOf(model: unknown): Obj[] {
    return isObject(model) ? arr(model.tables) : [];
}

/** The handles of every table, column and measure of `model`. */
export function handlesOf(model: unknown): Handles {
    const table = new Map<string, string>();
    const column = new Map<string, string>();
    const measure = new Map<string, string>();
    tablesOf(model).forEach((t, i) => {
        const id = str(t.id);
        const h = `t${i + 1}`;
        table.set(id, h);
        if (str(t.key)) table.set(str(t.key), h);
        arr(t.fields).forEach((f, j) => { if (str(f.key)) column.set(colKey(id, str(f.key)), `c${j + 1}`); });
    });
    (isObject(model) ? arr(model.measures) : []).forEach((m, i) => {
        for (const ref of [m.id, m.key]) if (str(ref)) measure.set(str(ref), `m${i + 1}`);
    });
    return { table, column, measure };
}

/** "t2", or the reference itself when it names no table of the model. */
export function tableHandle(h: Handles, ref: unknown): string {
    return h.table.get(str(ref)) ?? str(ref);
}

/** "t1.c3" for a field of a table, or "t1.<key>" for a column the table does not keep as a field. */
export function columnHandle(h: Handles, model: unknown, tableRef: unknown, fieldKey: unknown): string {
    const t = tablesOf(model).find((x) => x.id === tableRef || x.key === tableRef);
    const th = tableHandle(h, tableRef);
    const c = t ? h.column.get(colKey(str(t.id), str(fieldKey))) : undefined;
    return `${th}.${c ?? str(fieldKey)}`;
}

/** A row count as the digest says it: exact below 100, else two significant digits ("~8.4k"). */
export function roundedRows(n: unknown): string | null {
    const v = typeof n === 'number' ? n : Number(n);
    if (!Number.isFinite(v) || v < 0) return null;
    if (v < 100) return `${Math.round(v)} rows`;
    const digits = Math.floor(Math.log10(v)) + 1;
    const unit = digits > 6 ? { d: 1e6, s: 'M' } : digits > 3 ? { d: 1e3, s: 'k' } : { d: 1, s: '' };
    const step = 10 ** (digits - 2);
    const rounded = Math.round(v / step) * step;
    const shown = Number((rounded / unit.d).toPrecision(2));
    return `~${shown}${unit.s} rows`;
}

/** The personal columns of a table, or none when the lineage cannot be read. */
function personalOf(model: unknown, table: Obj): Record<string, string> {
    try {
        return personalFieldsOf(model, table);
    } catch {
        return {};
    }
}

/** The key columns of a table: unique fields, and on a raw table the load key of its source. */
function keysOf(model: unknown, table: Obj): Set<string> {
    const keys = new Set(arr(table.fields).filter((f) => f.unique === true).map((f) => str(f.key)));
    for (const s of loadSources(model)) {
        const load = isObject(s.load) ? s.load : {};
        if (load.target !== table.id) continue;
        const k = load.key;
        for (const one of Array.isArray(k) ? k : [k]) if (typeof one === 'string') keys.add(one);
    }
    return keys;
}

/** One column as "key:type", with its relation target, key and personal marks. */
function columnText(h: Handles, f: Obj, keys: Set<string>, personal: Record<string, string>): string {
    const key = str(f.key);
    const rel = isObject(f.relation) ? `→${tableHandle(h, f.relation.table)}` : '';
    const options = Array.isArray(f.options) ? `(${f.options.length})` : '';
    const marks = [keys.has(key) ? 'key' : '', Object.hasOwn(personal, key) ? 'P' : '', f.computed ? '=' : ''].filter(Boolean).join(' ');
    return `${key}:${str(f.type) || 'text'}${options}${rel}${marks ? ` ${marks}` : ''}`;
}

/** The source a raw table loads from, by name. */
function sourceNameOf(model: unknown, table: Obj): string | null {
    const s = loadSources(model).find((c) => isObject(c.load) && c.load.target === table.id);
    return s ? str(s.name) || str(s.id) : null;
}

/** Where a table comes from: its steps and the table they start from, and the source a raw table loads from. */
function originParts(h: Handles, model: unknown, t: Obj, raw: boolean): string[] {
    const out: string[] = [];
    const steps = isObject(t.recipe) && Array.isArray(t.recipe.steps) ? t.recipe.steps : null;
    if (steps) {
        out.push(`${steps.length} step${steps.length === 1 ? '' : 's'}`);
        const first = isObject(steps[0]) ? steps[0].from : undefined;
        if (typeof first === 'string') out.push(`from ${tableHandle(h, first)}`);
    }
    const source = raw ? sourceNameOf(model, t) : null;
    if (source) out.push(`from source ${source}`);
    return out;
}

/** The table line: handle, name, id and key, layer, rounded rows, steps and where it comes from. */
function tableText(h: Handles, model: unknown, t: Obj, rowCounts: unknown): string {
    const id = str(t.id);
    const key = str(t.key);
    const raw = isRawTable(t);
    const layer = raw ? 'raw' : isModelTable(t) ? 'model' : '';
    const rows = roundedRows(isObject(rowCounts) ? rowCounts[id] : undefined);
    const head = `${tableHandle(h, id)} ${str(t.name) || key} [${id}${key && key !== id ? ` · ${key}` : ''}]`;
    return [head, layer, rows, ...originParts(h, model, t, raw)].filter(Boolean).join(' · ');
}

/** The column lines of a table, a few columns per line. */
function columnLines(h: Handles, model: unknown, t: Obj): string[] {
    const keys = keysOf(model, t);
    const personal = personalOf(model, t);
    const cols = arr(t.fields).map((f, j) => `c${j + 1} ${columnText(h, f, keys, personal)}`);
    const out: string[] = [];
    for (let i = 0; i < cols.length; i += 4) out.push(`   ${cols.slice(i, i + 4).join(' · ')}`);
    return out;
}

/** One line per relation field: the link from the field to the table it points at. */
function linkLines(h: Handles, model: unknown): string[] {
    const out: string[] = [];
    for (const t of tablesOf(model)) {
        for (const f of arr(t.fields)) {
            if (f.type !== 'relation' || !isObject(f.relation)) continue;
            const many = f.relation.multiple === true || f.relation.cardinality === 'many' ? ' (many)' : '';
            out.push(`l${out.length + 1} ${columnHandle(h, model, t.id, f.key)} → ${tableHandle(h, f.relation.table)}${many}`);
        }
    }
    return out;
}

/** A measure as its handle, name, key and what it totals; a calculation as its formula over other measures. */
function measureText(h: Handles, model: unknown, m: Obj, i: number): string {
    const head = `m${i + 1} ${str(m.name) || str(m.key)} [${str(m.key) || str(m.id)}]`;
    if (typeof m.calc === 'string') return `${head} · = ${m.calc.slice(0, 80)}`;
    const agg = isObject(m.agg) ? m.agg : {};
    const table = m.table ?? m.tableId;
    const what = typeof agg.field === 'string' ? columnHandle(h, model, table, agg.field) : `${tableHandle(h, table)}${typeof agg.expr === 'string' ? ' (expression)' : ''}`;
    const date = typeof m.dateField === 'string' ? ` · date ${columnHandle(h, model, table, m.dateField)}` : '';
    const where = m.where ? ' · filtered' : '';
    return `${head} · ${str(agg.fn) || 'count'} ${what}${date}${where}`;
}

/** The calendar line, when the app has one. */
function calendarLine(model: unknown): string | null {
    const c = isObject(model) && isObject(model.calendar) ? model.calendar : null;
    if (!c) return null;
    const parts = [str(c.timeZone), typeof c.weekStart === 'string' || typeof c.weekStart === 'number' ? `week starts ${String(c.weekStart)}` : '', typeof c.fiscalYearStartMonth === 'number' && c.fiscalYearStartMonth !== 1 ? `fiscal year from month ${c.fiscalYearStartMonth}` : ''].filter(Boolean);
    return `calendar ${parts.join(' · ') || 'set'}`;
}

type DigestInput = { dataModel?: unknown; rowCounts?: unknown };

/** The lines of the digest with every column, or with table lines only (`columns: false`). */
function digestLines(draft: DigestInput, columns: boolean): string[] {
    const model = draft.dataModel;
    const h = handlesOf(model);
    const tables = tablesOf(model);
    const lines = [DIGEST_HEAD];
    const cal = calendarLine(model);
    if (cal) lines.push(cal);
    if (!tables.length) lines.push('no tables yet');
    for (const t of tables) {
        lines.push(columns ? tableText(h, model, t, draft.rowCounts) : `${tableText(h, model, t, draft.rowCounts)} · ${arr(t.fields).length} columns`);
        if (columns) lines.push(...columnLines(h, model, t));
    }
    lines.push(...linkLines(h, model));
    (isObject(model) ? arr(model.measures) : []).forEach((m, i) => lines.push(measureText(h, model, m, i)));
    return lines;
}

const COLUMNS_NOTE = 'columns of one table: app_get_data_model { view: "object", object: <id> }';

/**
 * The digest of the draft's data model, at most `maxChars` characters: every column when that
 * fits, else one line per table, else the first tables with how many were left out.
 */
export function renderDataDigest(draft: DigestInput, maxChars: number = DIGEST_MAX_CHARS): string {
    const full = digestLines(draft, true).join('\n');
    if (full.length <= maxChars) return full;
    const lines = [...digestLines(draft, false), COLUMNS_NOTE];
    const text = lines.join('\n');
    if (text.length <= maxChars) return text;
    const kept: string[] = [];
    let used = 0;
    for (const [i, line] of lines.entries()) {
        const tail = `+${lines.length - i} more lines: app_get_data_model { view: "overview" }`;
        if (used + line.length + 1 + tail.length > maxChars) {
            kept.push(tail);
            break;
        }
        kept.push(line);
        used += line.length + 1;
    }
    return kept.join('\n');
}
