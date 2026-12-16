/** Translate a spreadsheet request to bounded OneSpace controls. The editor,
 * which alone holds the live workbook, validates every range and cell again.
 * Plan the whole request before releasing even the first control. */
import { z } from 'zod';
import { pageLine } from '../../../core/conversation/oneSpacePage.mts';
import { parseCell, parseRange, rangeName } from '../../../core/documents/ooxml/xlsx/cellRef.mts';

export const INSPECT = 'onespace_excel_inspect';
export const EDIT = 'onespace_excel_edit';
export const views = ['summary', 'cells', 'styles', 'find', 'totals', 'group'] as const;
export const reviewModes = ['direct', 'user_requested', 'uncertain_loss'] as const;
export const kinds = {
    fill_selection: 'selection', write_range: 'write', select: 'select', clear: 'clear',
    switch_sheet: 'switch', add_sheet: 'add', rename_sheet: 'rename',
    set_cells: 'cells', format_range: 'format', append_rows: 'append', append_column: 'column', fill_down: 'fill',
    summarize: 'summarize', add_chart: 'chart', add_conditional_format: 'conditional', freeze_panes: 'freeze',
    set_column_width: 'width', set_row_height: 'height', autofit_columns: 'autofit', set_table_style: 'table',
    insert_rows: 'insert', delete_rows: 'delete', sample_rows: 'sample',
} as const;
const sheet = pageLine(31).refine(v => v === v.trim() && !/[\[\]:*?/\\]|^'|'$/.test(v));
const line = pageLine(500).refine(v => !/[<>@]/.test(v));
const address = /^[a-z]{1,3}[1-9]\d{0,6}$/i;
const cell = z.string().regex(address).refine(v => !!parseCell(v));
const examples = z.strictObject({
    template: z.enum(['crm', 'sales', 'products', 'team']),
    count: z.int().min(1).max(2000), anchor: cell.optional(),
    language: z.enum(['nl', 'en']).optional(),
});
const range = z.string().regex(/^(?:[a-z]{1,3}[1-9]\d{0,6}(?::[a-z]{1,3}[1-9]\d{0,6})?|[a-z]{1,3}:[a-z]{1,3}|[1-9]\d{0,6}:[1-9]\d{0,6})$/i)
    .refine(v => !!parseRange(v));
const inspect = z.strictObject({
    sheet: sheet.optional(), view: z.enum(views).optional(), range: pageLine(60).optional(),
    query: pageLine(100).optional(), cursor: z.int().nonnegative().optional(),
    groupBy: z.string().regex(/^[A-Z]{1,3}$/i).optional(), valueColumn: z.string().regex(/^[A-Z]{1,3}$/i).optional(),
});
const operation = z.looseObject({
    op: z.enum(Object.keys(kinds) as (keyof typeof kinds)[]), sheet: sheet.optional(), review: z.enum(reviewModes).optional(),
});
const edit = z.strictObject({ operations: z.array(operation).min(1).max(30) });
type Fields = Record<string, unknown>;
export type ExcelStep = { controlId: string; value: string; askApproval: boolean; before: string; after: string };
const invalid = (): never => { throw new Error('Invalid Excel operation'); };
const encode = (data: unknown) => JSON.stringify(data).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e');

function target(sheetName: string | undefined, fields: Fields) {
    if (typeof fields.range !== 'string') return sheetName;
    const i = fields.range.lastIndexOf('!');
    if (i !== -1) {
        const name = sheet.parse(fields.range.slice(0, i).replace(/^'(.*)'$/, '$1').replaceAll("''", "'"));
        if (sheetName !== undefined && sheetName !== name) invalid();
        sheetName = name;
        fields.range = fields.range.slice(i + 1);
    }
    fields.range = range.parse(fields.range);
    return sheetName;
}

// Split literals only on record boundaries. Formula fills, charts and
// aggregations keep their range references regardless of workbook size.
function blocks<T>(items: T[], render: (part: T[]) => string, emit: (value: string) => void) {
    if (!items.length) invalid();
    let part: T[] = [];
    for (const item of items) {
        if (part.length && render([...part, item]).length > 470) {
            emit(render(part));
            part = [];
        }
        part.push(item);
    }
    emit(render(part));
}

function keys(data: Fields, allowed: string[]) {
    if (Object.keys(data).some(k => !allowed.includes(k))) invalid();
}
const literal = z.union([z.number(), z.boolean(), pageLine(500)]);
const matrix = z.array(z.array(z.union([literal, z.literal('')])).min(1)).min(1);

// Keep the coordinates explicit for every piece, even if a single wide
// row needs splitting. Validate the entire matrix before dispatching it.
function rectangle(ref: string, rows: z.infer<typeof matrix>, emit: (v: string) => void) {
    const area = parseRange(ref) ?? invalid();
    const width = area.right - area.left + 1;
    const canonical = rangeName(area);
    const sameCell = !canonical.includes(':') && ref.toUpperCase() === canonical + ':' + canonical;
    if (area.bottom - area.top + 1 !== rows.length || rows.some(row => row.length !== width)
        || (!sameCell && canonical !== ref.toUpperCase())) invalid();
    type Grid = typeof rows;
    function piece(data: Grid, top: number, left: number) {
        const bottom = top + data.length - 1;
        const right = left + data[0].length - 1;
        const value = rangeName({ top, left, bottom, right }) + '=' + encode(data);
        if (value.length <= 500) return emit(value);
        if (data.length > 1) {
            const n = Math.floor(data.length / 2);
            piece(data.slice(0, n), top, left);
            piece(data.slice(n), top + n, left);
        } else {
            const n = Math.floor(data[0].length / 2);
            if (!n) invalid();
            piece([data[0].slice(0, n)], top, left);
            piece([data[0].slice(n)], top, left + n);
        }
    }
    piece(rows, area.top, area.left);
}

function write(data: Fields, selected: boolean, emit: (v: string) => void) {
    keys(data, selected ? ['value', 'values'] : ['range', 'value', 'values']);
    const ref = selected ? '' : range.parse(data.range);
    if (data.values !== undefined) {
        if (data.value !== undefined) invalid();
        const rows = matrix.parse(data.values);
        if (selected) emit(encode(rows));
        else rectangle(ref, rows, emit);
        return;
    }
    const text = String(literal.parse(data.value));
    if (text.startsWith('[')) invalid();
    const content = text.startsWith('=') && /[<>]/.test(text) ? encode([[text]]) : text;
    emit((ref ? ref + '=' : '') + content);
}

function pack(kind: string, data: Fields, emit: (v: string) => void) {
    if (kind === 'cells') {
        keys(data, ['cells', 'replaceFormula']);
        const values = z.record(cell, z.unknown()).parse(data.cells);
        const entries = Object.entries(values);
        if (new Set(Object.keys(values).map(k => k.toUpperCase())).size !== entries.length) invalid();
        const replaceFormula = z.boolean().optional().parse(data.replaceFormula);
        blocks(entries, part => encode({ cells: Object.fromEntries(part), replaceFormula }), emit);
    } else if (kind === 'sample') {
        emit(encode(examples.parse(data)));
    } else if (kind === 'append') {
        keys(data, ['rows']);
        const rows = z.array(z.union([z.array(z.unknown()).min(1), z.record(z.string(), z.unknown())])).min(1).parse(data.rows);
        const first = rows[0];
        if (rows.some(row => Array.isArray(first) ? !Array.isArray(row) || first.length !== row.length : Array.isArray(row))) invalid();
        blocks(rows, part => encode({ rows: part }), emit);
    } else if (kind === 'write' || kind === 'selection') {
        write(data, kind === 'selection', emit);
    } else if (kind === 'select' || kind === 'clear') {
        keys(data, ['range']);
        emit(range.parse(data.range));
    } else if (['add', 'rename', 'switch'].includes(kind)) {
        keys(data, ['name']);
        emit(sheet.parse(data.name));
    } else {
        if (Object.hasOwn(data, 'controlId') || Object.hasOwn(data, 'askApproval')) invalid();
        emit(encode(data));
    }
}

function queryPlan(args: unknown) {
    const { sheet: tab, ...params } = inspect.parse(args);
    const destination = target(tab, params);
    params.view ??= params.range ? 'cells' : 'summary';
    if (params.view === 'find' && !params.query || params.view === 'group' && !(params.groupBy && params.valueColumn)) invalid();
    return { destination, value: encode(params) };
}

function editTarget(kind: string, tab: string | undefined, data: Fields, current: string) {
    if (kind === 'add' || kind === 'switch') {
        if (tab && data.name === undefined) data.name = tab;
        if (tab && tab !== data.name) invalid();
        return;
    }
    if (kind === 'selection' && tab && tab !== current) invalid();
    if (kind !== 'summarize') return target(tab, data);
    const source = target(sheet.optional().parse(data.sourceSheet), data);
    if (source) data.sourceSheet = source;
    return tab;
}

export function excelPlan(name: string, args: unknown, active: string, budget: number): ExcelStep[] {
    const steps: ExcelStep[] = [];
    let current = active;
    const add = (kind: string, value: string, askApproval = false) => {
        if (steps.length >= budget) invalid();
        const after = ['switch', 'add', 'rename'].includes(kind) ? value : current;
        steps.push({ controlId: 'xlsx_' + kind, value: line.parse(value), askApproval, before: current, after });
        current = after;
    };
    const activate = (tab?: string) => { if (tab && tab !== current) add('switch', tab); };
    if (name === INSPECT) {
        const { destination, value } = queryPlan(args);
        activate(destination);
        add('inspect', value);
    } else if (name === EDIT) {
        for (const { op, sheet: tab, review, ...data } of edit.parse(args).operations) {
            const kind = kinds[op];
            const ask = review === 'user_requested' || review === 'uncertain_loss';
            if (kind === 'format' && data.refs !== undefined) {
                const { refs, ...style } = data;
                if (style.range !== undefined) invalid();
                for (const ref of z.array(pageLine(60)).min(1).max(30).parse(refs)) {
                    const targetRange = { ...style, range: ref };
                    activate(target(tab, targetRange));
                    pack(kind, targetRange, value => add(kind, value, ask));
                }
            } else if (kind === 'add' && data.rows !== undefined) {
                const { rows, ...fields } = data;
                editTarget(kind, tab, fields, current);
                pack(kind, fields, value => add(kind, value, ask));
                const values = matrix.parse(rows);
                const ref = rangeName({ top: 1, left: 1, bottom: values.length, right: values[0].length });
                rectangle(ref, values, value => add('write', value, ask));
            } else {
                activate(editTarget(kind, tab, data, current));
                pack(kind, data, value => add(kind, value, ask));
            }
        }
    } else invalid();
    return steps;
}
