/**
 * Which dates of the app's data fall outside the years of its calendar. The calendar has one row
 * per day from its first to its last year (by default 1990 to ten years ahead); a fact dated
 * outside them lands in a split by date without a period name, and nothing said so. The calendar
 * panel reads the earliest and latest date of every date field a measure counts by and names the
 * ones that fall outside, so a person widens the years before a report goes wrong.
 *
 * Pure: CalendarDataSpan.tsx sends the reads (one inline aggregate per field, through the data
 * batch) and shows the sentence.
 */
import type { MeasureModel } from './measuresModel';
import { measuresOf } from './measuresModel';
import { tableByRef } from './measureEdit';

type Obj = Record<string, unknown>;

/** The years a calendar covers when its form leaves them empty (server core/dataEngine/measures/calendarTable.mts). */
const DEFAULT_FIRST_YEAR = 1990;
const DEFAULT_YEARS_AHEAD = 10;

/** One date field a measure counts by: its table (by id, as reads name it), the field, and its name in words. */
export interface DatedField { id: string; tableId: string; field: string; label: string }

/** The date fields the app's measures count by, each once; a date over a relation is left out (an aggregate over one table cannot read it). */
export function datedFields(model: MeasureModel | null | undefined): DatedField[] {
    const out: DatedField[] = [];
    for (const m of measuresOf(model)) {
        const dated = datedFieldOf(model, m.calc ? undefined : m.table, m.dateField);
        if (dated && !out.some((d) => d.tableId === dated.tableId && d.field === dated.field)) out.push({ ...dated, id: `span${out.length}` });
    }
    return out;
}

type NamedTable = { id?: string; key?: string; name?: string; fields?: Array<{ key?: string; name?: string }> };

/** The date field `dateField` of the table `tableRef`, named in words; null for none or a path. */
function datedFieldOf(model: MeasureModel | null | undefined, tableRef: string | undefined, dateField: string | undefined): Omit<DatedField, 'id'> | null {
    if (!tableRef || !dateField || dateField.includes('.')) return null;
    const table = tableByRef(model, tableRef) as NamedTable | undefined;
    const tableId = table?.id || table?.key;
    if (!table || !tableId) return null;
    const field = (table.fields || []).find((f) => f.key === dateField);
    return { tableId, field: dateField, label: `${table.name || tableId} › ${field?.name || dateField}` };
}

/** The read of one field's earliest and latest date. */
export function spanRead(d: DatedField): Obj {
    return { id: d.id, kind: 'aggregate', tableId: d.tableId, aggregates: [{ fn: 'min', as: 'first', field: d.field }, { fn: 'max', as: 'last', field: d.field }] };
}

const yearOf = (v: unknown): number | null => {
    const m = typeof v === 'string' ? /^(\d{4})-/.exec(v) : null;
    return m ? Number(m[1]) : null;
};

/** The years a calendar draft covers: its own, else the server's defaults. */
export function coveredYears(firstYear: string, lastYear: string, now: Date = new Date()): { from: number; to: number } {
    const year = (text: string): number | null => (/^\d{4}$/.test(text.trim()) ? Number(text.trim()) : null);
    return { from: year(firstYear) ?? DEFAULT_FIRST_YEAR, to: year(lastYear) ?? now.getUTCFullYear() + DEFAULT_YEARS_AHEAD };
}

/** A field whose dates reach outside the calendar: its name and its first and last year. */
export interface OutsideSpan { label: string; first: number; last: number }

/** The fields whose earliest or latest date lies outside `years`, from the answers by read id (the first row of each). */
export function outsideSpan(fields: DatedField[], answers: Record<string, Obj | undefined>, years: { from: number; to: number }): OutsideSpan[] {
    return fields.flatMap((d) => {
        const first = yearOf(answers[d.id]?.first);
        const last = yearOf(answers[d.id]?.last);
        if (first === null || last === null) return [];
        return first < years.from || last > years.to ? [{ label: d.label, first, last }] : [];
    });
}
