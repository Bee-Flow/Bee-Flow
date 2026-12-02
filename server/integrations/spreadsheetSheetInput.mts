/**
 * create_spreadsheet's formatting input, read and checked: per sheet the number formats (`formats`), the
 * conditional formatting rules (`conditionalFormats`) and the charts (`charts`, which may read another sheet), turned
 * into what the .xlsx writer takes (core/documents/office/xlsxWorkbook.js `look` and `charts`), plus a plain summary
 * of what the file holds, so the chat can only claim what is in it.
 *
 * Every mistake is an { error } the model can fix by calling again. Pure, no I/O.
 */
import { createRequire } from 'node:module';
import { envCap } from '../utils/envNumber.mts';
import { COLOUR_NAMES, NUMBER_FORMAT_TYPES, colourOf, currencyCode, fontForFill, type NumberFormatType } from '../core/documents/office/xlsxStyles.mts';
import { RULE_OPERATORS, parseA1Range, rangeText, withDateSerials, type ConditionalRule, type FormatRange, type RuleWhen, type SheetLook } from '../core/documents/office/xlsxSheetLook.mts';

const nodeRequire = createRequire(import.meta.url);

export const CHART_KINDS = ['bar', 'hbar', 'stacked', 'line', 'area', 'pie', 'doughnut', 'scatter'];
export const RULE_KINDS: string[] = [...RULE_OPERATORS, 'formula'];

type Fail = { error: string };
type Raw = Record<string, unknown>;
type Matrix = unknown[][];

export interface WriterChart {
    type: string; dataRange: string; categoriesRange?: string; anchor: string; sheet: string;
    title?: string; format?: string; currency?: string; width?: number; height?: number;
}
export interface PreparedSheet { name: string; matrix: Matrix; look: SheetLook; charts: WriterChart[]; values?: Record<string, unknown> }
export interface Prepared {
    sheets: PreparedSheet[];
    summary: string;
    counts: { formulas: number; numberFormats: number; conditionalRules: number; charts: number };
}

const isFail = (v: unknown): v is Fail => !!v && typeof v === 'object' && 'error' in v;
const shown = (v: unknown): string => String(v ?? '').slice(0, 40);
/** A sheet name as a formula writes it: quoted when it holds anything but letters, digits and "_". */
const sheetRef = (name: string): string => ([...name].every((ch) => /[\p{L}\p{N}_]/u.test(ch)) ? name : `'${name.replace(/'/g, "''")}'`);

/** Per sheet, the most formats, rules and charts one call may give (0 = no limit). */
function maxPerSheet(): number {
    const cap = envCap('SPREADSHEET_TOOL_MAX_RULES', 200);
    return cap > 0 ? cap : Number.POSITIVE_INFINITY;
}

function readFormat(f: unknown, where: string, lastRow: number): FormatRange | Fail {
    if (!f || typeof f !== 'object') return { error: `${where}: each format is an object { range, type }.` };
    const raw = f as Raw;
    const range = parseA1Range(raw.range, lastRow);
    if (!range) return { error: `${where}: "${shown(raw.range)}" is not a range. Use a column letter ("F"), columns ("F:G") or cells ("F2:F6").` };
    if (!NUMBER_FORMAT_TYPES.includes(raw.type as NumberFormatType)) return { error: `${where}: type must be one of ${NUMBER_FORMAT_TYPES.join(', ')}.` };
    const out: FormatRange = { range, type: raw.type as NumberFormatType };
    if (out.type === 'currency') {
        const code = currencyCode(raw.currency);
        if (!code) return { error: `${where}: currency must be an ISO code like EUR, USD or GBP.` };
        out.currency = code;
    }
    if (raw.decimals !== undefined) {
        if (!Number.isInteger(raw.decimals) || (raw.decimals as number) < 0 || (raw.decimals as number) > 6) return { error: `${where}: decimals must be a whole number from 0 to 6.` };
        out.decimals = raw.decimals as number;
    }
    return out;
}

/** The fill and text colour of a rule: light red with dark red text when it names neither. */
function ruleColours(raw: Raw, where: string): { fill: string | null; font: string | null } | Fail {
    if (raw.fill === undefined && raw.fontColor === undefined) return { fill: colourOf('red'), font: colourOf('red', true) };
    const fill = raw.fill === undefined ? null : colourOf(raw.fill);
    if (raw.fill !== undefined && !fill) return { error: `${where}: fill must be a colour name (${COLOUR_NAMES.join(', ')}) or "#RRGGBB".` };
    const font = raw.fontColor === undefined ? fontForFill(raw.fill) : colourOf(raw.fontColor, true);
    if (raw.fontColor !== undefined && !font) return { error: `${where}: fontColor must be a colour name (${COLOUR_NAMES.join(', ')}) or "#RRGGBB".` };
    return { fill, font };
}

function ruleCondition(raw: Raw, where: string): Pick<ConditionalRule, 'when' | 'value' | 'value2' | 'formula'> | Fail {
    const when = raw.when as RuleWhen;
    if (!RULE_KINDS.includes(when)) return { error: `${where}: when must be one of ${RULE_KINDS.join(', ')}.` };
    if (when === 'formula') {
        const formula = typeof raw.formula === 'string' ? raw.formula.trim() : '';
        if (!formula || formula.length > 500) return { error: `${where}: a formula rule needs \`formula\`, like "=$H2<100" (true = formatted).` };
        return { when, formula };
    }
    if (typeof raw.value !== 'number' || !Number.isFinite(raw.value)) return { error: `${where}: \`value\` must be a number.` };
    const two = when === 'between' || when === 'notBetween';
    if (two && (typeof raw.value2 !== 'number' || !Number.isFinite(raw.value2))) return { error: `${where}: ${when} needs \`value2\`, the upper bound.` };
    return two ? { when, value: raw.value, value2: raw.value2 as number } : { when, value: raw.value };
}

function readRule(r: unknown, where: string, lastRow: number): ConditionalRule | Fail {
    if (!r || typeof r !== 'object') return { error: `${where}: each rule is an object { range, when, value, fill }.` };
    const raw = r as Raw;
    const range = parseA1Range(raw.range, lastRow);
    if (!range) return { error: `${where}: "${shown(raw.range)}" is not a range. Use a column letter ("H") or cells ("H2:H6").` };
    const condition = ruleCondition(raw, where);
    if (isFail(condition)) return condition;
    const colours = ruleColours(raw, where);
    if (isFail(colours)) return colours;
    return { range, ...condition, ...colours };
}

/** Read a list with `read`; the first failure wins. */
function readList<T>(list: unknown, key: string, label: string, read: (item: unknown, where: string) => T | Fail): T[] | Fail {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list)) return { error: `${label}: \`${key}\` must be a list.` };
    if (list.length > maxPerSheet()) return { error: `${label}: at most ${maxPerSheet()} ${key} per sheet.` };
    const out: T[] = [];
    for (const [k, item] of list.entries()) {
        const got = read(item, `${label}, ${key} ${k + 1}`);
        if (isFail(got)) return got;
        out.push(got);
    }
    return out;
}

function readLook(raw: Raw, label: string, matrix: Matrix): SheetLook | Fail {
    const lastRow = matrix.length - 1;
    const formats = readList(raw.formats, 'formats', label, (f, w) => readFormat(f, w, lastRow));
    if (isFail(formats)) return formats;
    const rules = readList(raw.conditionalFormats, 'conditionalFormats', label, (r, w) => readRule(r, w, lastRow));
    if (isFail(rules)) return rules;
    return { header: matrix.length > 0, formats, rules };
}

/** "Hours!B2:B6" / "'My tab'!B2:B6" / "B2:B6" → its sheet (null when none) and its cells. */
function splitRef(text: unknown): { sheet: string | null; cells: string } {
    const s = typeof text === 'string' ? text.trim() : '';
    const bang = s.lastIndexOf('!');
    if (bang < 0) return { sheet: null, cells: s };
    let sheet = s.slice(0, bang).trim();
    if (sheet.length > 1 && sheet.startsWith("'") && sheet.endsWith("'")) sheet = sheet.slice(1, -1).replace(/''/g, "'");
    return { sheet, cells: s.slice(bang + 1).split('$').join('').toUpperCase() };
}

interface ChartCtx { names: string[]; given: string[]; here: number }

/** The index of the sheet a reference names (its given or its final name, any case), the chart's own when none. */
function sheetIndexOf(sheet: string | null, ctx: ChartCtx): number {
    if (sheet === null) return ctx.here;
    const want = sheet.toLowerCase();
    const at = ctx.names.findIndex((n) => n.toLowerCase() === want);
    return at >= 0 ? at : ctx.given.findIndex((n) => n.toLowerCase() === want);
}

function chartSource(raw: Raw, where: string, ctx: ChartCtx): { src: number; dataRange: string; categoriesRange?: string } | Fail {
    const { parseRange } = nodeRequire('../core/documents/sheetAssist/sheetRefs') as { parseRange: (r: string) => unknown };
    const data = splitRef(raw.dataRange);
    const cats = raw.categoriesRange === undefined ? null : splitRef(raw.categoriesRange);
    const src = sheetIndexOf(data.sheet, ctx);
    if (src < 0) return { error: `${where}: dataRange names the sheet "${shown(data.sheet)}", which is not in this workbook. Its sheets: ${ctx.names.join(', ')}.` };
    if (!parseRange(data.cells)) return { error: `${where}: dataRange must be cells in columns A to Z, like "Hours!H2:H6" (a sheet name and "!" when the data is on another sheet).` };
    if (cats && sheetIndexOf(cats.sheet ?? ctx.names[src], ctx) !== src) return { error: `${where}: categoriesRange must be on the same sheet as dataRange.` };
    if (cats && !parseRange(cats.cells)) return { error: `${where}: categoriesRange must be cells in columns A to Z, like "Hours!A2:A6".` };
    if (raw.type === 'scatter' && !cats) return { error: `${where}: a scatter chart needs categoriesRange, the numeric x values.` };
    return cats ? { src, dataRange: data.cells, categoriesRange: cats.cells } : { src, dataRange: data.cells };
}

/** The chart's number format: the one the first data cell carries, if any. */
function chartFormat(look: SheetLook, dataRange: string): Pick<WriterChart, 'format' | 'currency'> {
    const first = parseA1Range(dataRange.split(':')[0], 0);
    const f = first && [...look.formats].reverse().find((x) => first.r0 >= x.range.r0 && first.r0 <= x.range.r1 && first.c0 >= x.range.c0 && first.c0 <= x.range.c1);
    if (!f) return {};
    if (f.type === 'currency') return { format: 'currency', currency: f.currency || 'EUR' };
    if (f.type === 'percent') return { format: 'percent' };
    return f.type === 'date' ? {} : { format: 'number' };
}

function readChart(c: unknown, where: string, ctx: ChartCtx, looks: SheetLook[]): (WriterChart & { src: number }) | Fail {
    if (!c || typeof c !== 'object') return { error: `${where}: each chart is an object { type, dataRange, categoriesRange }.` };
    const raw = c as Raw;
    if (!CHART_KINDS.includes(String(raw.type))) return { error: `${where}: type must be one of ${CHART_KINDS.join(', ')}.` };
    const source = chartSource(raw, where, ctx);
    if (isFail(source)) return source;
    const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : undefined;
    return {
        type: String(raw.type), ...source, sheet: ctx.names[source.src], anchor: '',
        ...(title ? { title } : {}), ...chartFormat(looks[source.src], source.dataRange),
    };
}

/** Where chart k of a sheet goes: beside the sheet's cells, or stacked down a sheet of its own (larger there). */
function placeCharts(charts: WriterChart[], matrix: Matrix): void {
    const width = matrix.reduce((n, row) => Math.max(n, row.length), 0);
    charts.forEach((chart, k) => {
        if (!width) {
            Object.assign(chart, { anchor: `A${1 + k * 24}`, width: 760, height: 440 });
        } else if (width + 1 <= 25) {
            chart.anchor = `${String.fromCharCode(65 + width + 1)}${2 + k * 22}`;
        } else {
            chart.anchor = `A${Math.min(2000, matrix.length + 3 + k * 22)}`;
        }
    });
}

/** A sheet's cells as typed text (the sheet engine's input), for the charts' cached values. */
function typedCells(matrix: Matrix): Record<string, string> {
    const out: Record<string, string> = {};
    matrix.forEach((row, ri) => row.slice(0, 26).forEach((v, ci) => {
        const name = `${String.fromCharCode(65 + ci)}${ri + 1}`;
        const formula = v && typeof v === 'object' ? (v as { formula?: unknown }).formula : undefined;
        if (typeof v === 'number' && Number.isFinite(v)) out[name] = String(v);
        else if (typeof formula === 'string') out[name] = `=${formula.replace(/^=/, '')}`;
        else if (typeof v === 'string' && !v.startsWith('=')) out[name] = v;
    }));
    return out;
}

/** The computed cells of the sheets charts read: best effort, a chart without them still works once recalculated. */
function chartValues(sheets: PreparedSheet[]): void {
    const read = new Set(sheets.flatMap((sh) => sh.charts.map((c) => c.sheet)));
    if (!read.size) return;
    try {
        const { evaluateSheet } = nodeRequire('../shared/expr/sheet.mjs') as { evaluateSheet: (cells: Record<string, string>, o: unknown) => Record<string, unknown> };
        const workbook = Object.fromEntries(sheets.map((sh) => [sh.name, typedCells(sh.matrix)]));
        for (const sh of sheets) if (read.has(sh.name)) sh.values = evaluateSheet(workbook[sh.name], { workbook, activeSheet: sh.name, locale: 'en' });
    } catch {
        // the charts keep their cell references; Excel and LibreOffice compute them on opening
    }
}

const isFormula = (v: unknown): boolean => !!v && typeof v === 'object' && typeof (v as { formula?: unknown }).formula === 'string' && String((v as { formula: string }).formula).replace(/^=/, '').trim() !== '';

const RULE_WORDS: Record<string, string> = {
    lessThan: '<', lessThanOrEqual: '<=', greaterThan: '>', greaterThanOrEqual: '>=', equal: '=', notEqual: '<>', between: 'between', notBetween: 'not between',
};

function ruleText(r: ConditionalRule): string {
    const test = r.when === 'formula' ? `formula ${r.formula}`
        : r.value2 !== undefined ? `${RULE_WORDS[r.when]} ${r.value} and ${r.value2}` : `${RULE_WORDS[r.when]} ${r.value}`;
    const look = [r.fill ? `fill #${r.fill}` : '', r.font ? `text #${r.font}` : ''].filter(Boolean).join(', ');
    return `${test} (${look})`;
}

function formatText(f: FormatRange): string {
    if (f.type === 'currency') return `currency ${f.currency}${f.decimals !== undefined ? `, ${f.decimals} decimals` : ''}`;
    return f.decimals !== undefined ? `${f.type}, ${f.decimals} decimals` : f.type;
}

/** What the file holds, in plain words for the model. */
function summaryOf(sheets: PreparedSheet[]): { text: string; counts: Prepared['counts'] } {
    const parts = sheets.map((sh) => {
        const cols = sh.matrix.reduce((n, row) => Math.max(n, row.length), 0);
        const formulas = sh.matrix.reduce((n, row) => n + row.filter(isFormula).length, 0);
        const cells = sh.matrix.length ? `${sh.matrix.length} rows x ${cols} columns, ${formulas} formulas, bold frozen header row` : 'no cells';
        return { formulas, text: `"${sh.name}" (${cells}${sh.charts.length ? `, ${sh.charts.length} chart(s)` : ''})` };
    });
    const formats = sheets.flatMap((sh) => sh.look.formats.map((f) => `${sheetRef(sh.name)}!${rangeText(f.range)} ${formatText(f)}`));
    const rules = sheets.flatMap((sh) => sh.look.rules.map((r) => `${sheetRef(sh.name)}!${rangeText(r.range)} ${ruleText(r)}`));
    const charts = sheets.flatMap((sh) => sh.charts.map((c) => `${c.type} chart${c.title ? ` "${c.title}"` : ''} on sheet "${sh.name}" reading ${sheetRef(c.sheet)}!${c.dataRange}${c.categoriesRange ? ` (labels ${sheetRef(c.sheet)}!${c.categoriesRange})` : ''}`));
    const text = `Contents: sheets ${parts.map((p) => p.text).join(', ')}. `
        + `Number formats: ${formats.length ? formats.join('; ') : 'none'}. `
        + `Conditional formatting: ${rules.length ? `${rules.length} rule(s): ${rules.join('; ')}` : 'none'}. `
        + `Charts: ${charts.length ? charts.join('; ') : 'none'}. `
        + 'Describe only what this list holds.';
    return {
        text,
        counts: { formulas: parts.reduce((n, p) => n + p.formulas, 0), numberFormats: formats.length, conditionalRules: rules.length, charts: charts.length },
    };
}

/**
 * The writer's sheets for create_spreadsheet's `sheets` (already shaped as matrices, header row first), or an error.
 * @param raw  the tool's sheets, for their formats, rules and charts
 * @param matrices  each sheet's cells (rowsToMatrix)
 */
export function prepareSheets(raw: Raw[], matrices: Matrix[]): Prepared | Fail {
    const { workbookSheetNames } = nodeRequire('../core/documents/office/xlsxWorkbook') as { workbookSheetNames: (l: { name?: string }[]) => string[] };
    const given = raw.map((sh, i) => (typeof sh.name === 'string' && sh.name.trim() ? sh.name.trim() : `Sheet${i + 1}`));
    const names = workbookSheetNames(given.map((name) => ({ name })));
    const looks: SheetLook[] = [];
    for (const [i, sh] of raw.entries()) {
        const look = readLook(sh, `Sheet ${i + 1} ("${given[i]}")`, matrices[i]);
        if (isFail(look)) return look;
        looks.push(look);
    }
    const sheets: PreparedSheet[] = [];
    for (const [i, sh] of raw.entries()) {
        const ctx = { names, given, here: i };
        const charts = readList(sh.charts, 'charts', `Sheet ${i + 1} ("${given[i]}")`, (c, w) => readChart(c, w, ctx, looks));
        if (isFail(charts)) return charts;
        const writerCharts: WriterChart[] = charts.map(({ src: _src, ...c }) => c);
        placeCharts(writerCharts, matrices[i]);
        sheets.push({ name: names[i], matrix: withDateSerials(matrices[i], looks[i].formats), look: looks[i], charts: writerCharts });
    }
    chartValues(sheets);
    const { text, counts } = summaryOf(sheets);
    return { sheets, summary: text, counts };
}
