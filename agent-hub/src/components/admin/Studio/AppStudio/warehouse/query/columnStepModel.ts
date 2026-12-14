/**
 * The drafts of the steps on columns and shape, without React: keep, rename, read as another type
 * (with the decimal sign and the order of a date), month columns to rows, a column with conditions,
 * and sort. stepModel.ts holds the other kinds and hands these to the functions here. Everything a
 * person types stays data: the server checks it with the kind's own check and builds the SQL.
 */
import type { RecipeColumn, RecipeStep } from '@/api/studioWarehouseModels';
import { columnNameOf } from '../models/modelTablesModel';

export const RETYPE_TARGETS = ['number', 'date', 'datetime', 'bool', 'text'] as const;
export const DECIMAL_SIGNS = [',', '.'] as const;
export const DATE_ORDERS = ['dmy', 'mdy', 'ymd'] as const;

export interface RetypeItem { column: string; to: string; decimal: string; order: string }

export type ColumnStepDraft =
    | { kind: 'keep'; columns: string[] }
    | { kind: 'rename'; items: Array<{ from: string; to: string }> }
    | { kind: 'retype'; items: RetypeItem[] }
    | { kind: 'unpivot'; columns: string[]; name: string; value: string; year: string }
    | { kind: 'conditional'; name: string; cases: Array<{ when: string; then: string }>; otherwise: string }
    | { kind: 'sort'; items: Array<{ column: string; desc: boolean }> };

export type ColumnStepKind = ColumnStepDraft['kind'];
export const COLUMN_STEP_KINDS: readonly ColumnStepKind[] = ['keep', 'rename', 'retype', 'unpivot', 'conditional', 'sort'];

/** Month names in Dutch and English, as the server reads the start of a column name. */
const MONTHS: Readonly<Record<string, number>> = {
    jan: 1, januari: 1, january: 1, feb: 2, februari: 2, february: 2, mrt: 3, mar: 3, maart: 3, march: 3, apr: 4, april: 4,
    mei: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, augustus: 8, august: 8,
    sep: 9, sept: 9, september: 9, okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

/** The month a column name starts with, or null. */
export function monthOfColumn(name: string): number | null {
    let letters = '';
    for (const ch of name) {
        if (ch < 'a' || ch > 'z') break;
        letters += ch;
    }
    return Object.hasOwn(MONTHS, letters) ? MONTHS[letters] : null;
}

const TEXT_TYPES = ['text', 'richtext', 'select', 'any'];
/** Whether a column holds text (a text can be read as a number, a date or yes/no). */
export const isTextColumn = (type: string | undefined): boolean => TEXT_TYPES.includes(type ?? '');

/** A first draft of a new step of this kind, over the columns there are. */
export function newColumnDraft(kind: ColumnStepKind, columns: readonly RecipeColumn[]): ColumnStepDraft {
    const first = columns[0]?.key ?? '';
    switch (kind) {
        case 'keep': return { kind, columns: columns.map((c) => c.key) };
        case 'rename': return { kind, items: [{ from: first, to: '' }] };
        case 'retype': return { kind, items: [{ column: columns.find((c) => isTextColumn(c.type))?.key ?? first, to: 'number', decimal: ',', order: 'dmy' }] };
        case 'unpivot': return { kind, columns: columns.filter((c) => monthOfColumn(c.key) !== null).map((c) => c.key), name: 'month', value: 'value', year: '' };
        case 'conditional': return { kind, name: '', cases: [{ when: '', then: '' }], otherwise: '' };
        case 'sort': return { kind, items: [{ column: first, desc: false }] };
    }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

function retypeDraft(body: Record<string, unknown>): ColumnStepDraft | null {
    const items = Object.entries(body).map(([column, target]) => {
        const o = isObject(target) ? target : {};
        return { column, to: String(o.to ?? ''), decimal: String(o.decimal ?? ','), order: String(o.order ?? 'dmy') };
    });
    return items.length ? { kind: 'retype', items } : null;
}

function conditionalDraft(body: Record<string, unknown>): ColumnStepDraft | null {
    const cases = Array.isArray(body.cases) ? body.cases.filter(isObject).map((c) => ({ when: String(c.when ?? ''), then: String(c.then ?? '') })) : [];
    return cases.length ? { kind: 'conditional', name: String(body.name ?? ''), cases, otherwise: body.else === undefined ? '' : String(body.else) } : null;
}

/** The draft of a step of one of these kinds already in the recipe, or null for a shape the form does not hold. */
export function columnDraftOf(kind: string, body: unknown): ColumnStepDraft | null {
    if (kind === 'keep') return Array.isArray(body) ? { kind, columns: texts(body) } : null;
    if (kind === 'sort') return Array.isArray(body) ? { kind, items: body.filter(isObject).map((s) => ({ column: String(s.column ?? ''), desc: s.desc === true })) } : null;
    if (!isObject(body)) return null;
    if (kind === 'rename') return { kind, items: Object.entries(body).map(([from, to]) => ({ from, to: String(to) })) };
    if (kind === 'retype') return retypeDraft(body);
    if (kind === 'unpivot') return { kind, columns: texts(body.columns), name: String(body.name ?? ''), value: String(body.value ?? ''), year: body.year === undefined ? '' : String(body.year) };
    if (kind === 'conditional') return conditionalDraft(body);
    return null;
}

/** One retyped column as the recipe spells it: a decimal sign for a text read as a number, an order for a text read as a date. */
function targetOf(item: RetypeItem, columns: readonly RecipeColumn[]): Record<string, string> {
    const text = isTextColumn(columns.find((c) => c.key === item.column)?.type);
    if (text && item.to === 'number') return { to: item.to, decimal: item.decimal };
    if (text && (item.to === 'date' || item.to === 'datetime')) return { to: item.to, order: item.order };
    return { to: item.to };
}

/** The step of a draft, as the recipe language spells it. */
export function columnStepOf(draft: ColumnStepDraft, columns: readonly RecipeColumn[]): RecipeStep {
    switch (draft.kind) {
        case 'keep': return { keep: draft.columns };
        case 'rename': return { rename: Object.fromEntries(draft.items.map((i) => [i.from, columnNameOf(i.to)])) };
        case 'retype': return { retype: Object.fromEntries(draft.items.map((i) => [i.column, targetOf(i, columns)])) };
        case 'unpivot': return { unpivot: { columns: draft.columns, name: columnNameOf(draft.name), value: columnNameOf(draft.value), ...(draft.year.trim() ? { year: Number(draft.year.trim()) } : {}) } };
        case 'conditional': return { conditional: { name: columnNameOf(draft.name), cases: draft.cases.map((c) => ({ when: c.when.trim(), then: c.then.trim() })), ...(draft.otherwise.trim() ? { else: draft.otherwise.trim() } : {}) } };
        case 'sort': return { sort: draft.items.map((s) => (s.desc ? { column: s.column, desc: true } : { column: s.column })) };
    }
}

const distinct = (list: string[]): boolean => new Set(list).size === list.length && list.every(Boolean);
const wholeYear = (text: string): boolean => text.trim() === '' || (Number.isInteger(Number(text.trim())) && Number(text.trim()) >= 1 && Number(text.trim()) <= 9999);

type Draft<K extends ColumnStepKind> = Extract<ColumnStepDraft, { kind: K }>;

const READY: { [K in ColumnStepKind]: (d: Draft<K>) => boolean } = {
    keep: (d) => d.columns.length > 0,
    rename: (d) => d.items.length > 0 && distinct(d.items.map((i) => i.from)) && distinct(d.items.map((i) => columnNameOf(i.to))),
    retype: (d) => d.items.length > 0 && distinct(d.items.map((i) => i.column)) && d.items.every((i) => !!i.to),
    unpivot: (d) => d.columns.length >= 2 && distinct([columnNameOf(d.name), columnNameOf(d.value)]) && wholeYear(d.year),
    conditional: (d) => !!columnNameOf(d.name) && d.cases.length > 0 && d.cases.every((c) => !!c.when.trim() && !!c.then.trim()),
    sort: (d) => d.items.length > 0 && distinct(d.items.map((s) => s.column)),
};

/** Whether a draft says enough to be added: the server's check says the rest, in words. */
export function columnDraftReady(draft: ColumnStepDraft): boolean {
    return (READY[draft.kind] as (d: ColumnStepDraft) => boolean)(draft);
}

/** Whether a year typed for month columns is a whole year (or left empty). */
export const yearOk = wholeYear;
