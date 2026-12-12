/**
 * The checks of a `measures` binding: { kind:'measures', measures, by?, filters?, params?, sort?, limit?, range?, topN?, pick? },
 * an entry of measures a key or { measure, variant?, share?, ignore?, as? } (measureVariants.mts).
 *
 * The shape is checked here; with the app's data model at hand the binding is also compiled, as
 * the owner, by the compiler the read runs (core/dataEngine/measures/measureCompiler.mts), so a
 * measure, a path, an operator or a sort column that the read would refuse is named at save time
 * with the read's own sentence. A filter value or a parameter may be a formula the browser
 * resolves first: the formula is checked as a formula, and stands in as a plain value for the
 * compile.
 */

import { createRequire } from 'node:module';
import { compileMeasureQuery } from '../../core/dataEngine/measures/measureCompiler.mts';
import { knownMeasuresHint } from '../measureBuilderLines.mts';
import { measureEntryKey } from '../../core/dataEngine/measures/measureEntry.mts';

const nodeRequire = createRequire(import.meta.url);
const { pushDataRef, isObject } = nodeRequire('./shared') as {
    pushDataRef(ctx: unknown, rec: Finding): void;
    isObject(v: unknown): v is Record<string, unknown>;
};
/** The formula check of the caller (bindings.js), handed in so this file does not import formulas.js back. */
type CheckFormula = (expr: unknown, path: string) => void;

type Finding = { code: string; severity: string; path: string; message: string; hint: string; msg?: { key: string; values?: Record<string, string> } };
type Ctx = { pushE(rec: Finding): void; dataMeasureModel?: unknown };

const BINDING_KEYS = new Set(['kind', 'measures', 'by', 'filters', 'params', 'sort', 'limit', 'pick', 'range', 'topN']);

/** An entry of measures: a key, or { measure: <key>, variant?, share?, ignore?, as? } (the compiler checks the words). */
const isEntry = (m: unknown): boolean => measureEntryKey(m) !== null;

/** `pick` as both runtimes read it (applyPick): { row?: 'first' | 'last', column?: <a column of the answer> }. */
function pickErrors(pick: unknown): string | null {
    if (pick === undefined) return null;
    if (!isObject(pick)) return 'pick is { row?: "first" | "last", column? }';
    const extra = Object.keys(pick).filter((k) => k !== 'row' && k !== 'column');
    if (extra.length) return `pick does not read ${extra.join(', ')}`;
    if (pick.row !== undefined && pick.row !== 'first' && pick.row !== 'last') return 'pick.row is "first" or "last"';
    if (pick.column !== undefined && (typeof pick.column !== 'string' || !pick.column)) return 'pick.column names a column of the answer';
    return null;
}

/** A picked column the answer does not have: the tile would stay empty. */
function checkPickColumn(pick: unknown, columns: string[], path: string, ctx: Ctx): void {
    const column = isObject(pick) ? pick.column : undefined;
    if (typeof column !== 'string' || columns.includes(column)) return;
    ctx.pushE({ code: 'binding.measures_invalid', severity: 'error', path: `${path}.pick.column`, message: `A measures binding picks "${column}", which is no column of its answer.`, hint: `Pick one of: ${columns.join(', ')}.` });
}

const isFormula =(v: unknown): v is { kind: 'formula'; expr: unknown } => isObject(v) && v.kind === 'formula';

/** The binding as the compiler reads it: a formula value stands in as a plain one. */
function compilable(value: Record<string, unknown>, path: string, checkFormula: CheckFormula): Record<string, unknown> {
    const query: Record<string, unknown> = { measures: value.measures };
    for (const key of ['by', 'sort', 'limit', 'range', 'topN'] as const) if (value[key] !== undefined) query[key] = value[key];
    if (Array.isArray(value.filters)) {
        query.filters = value.filters.map((f, i) => {
            if (!isObject(f) || !isFormula(f.value)) return f;
            checkFormula(f.value.expr, `${path}.filters[${i}].value.expr`);
            return { ...f, value: 0 };
        });
    } else if (value.filters !== undefined) query.filters = value.filters;
    if (isObject(value.params)) {
        query.params = Object.fromEntries(Object.entries(value.params).map(([name, v]) => {
            if (!isFormula(v)) return [name, v];
            checkFormula(v.expr, `${path}.params.${name}.expr`);
            return [name, 0];
        }));
    } else if (value.params !== undefined) query.params = value.params;
    return query;
}

export function validateMeasureBinding(value: Record<string, unknown>, path: string, ctx: Ctx, checkFormula: CheckFormula): void {
    const extra = Object.keys(value).filter((k) => !BINDING_KEYS.has(k));
    if (extra.length) {
        ctx.pushE({ code: 'binding.measures_invalid', severity: 'error', path, message: `A measures binding does not read ${extra.join(', ')}.`, hint: 'Use measures, by, filters, params, sort, limit, range, topN and pick.' });
    }
    if (!Array.isArray(value.measures) || value.measures.length === 0 || !value.measures.every(isEntry)) {
        ctx.pushE({
            code: 'binding.measures_invalid', severity: 'error', path: `${path}.measures`, message: 'A measures binding names the measures it reads.',
            hint: 'Use measures: ["<measure key>", { measure: "<key>", variant: { compare: "previousYear" } }], keys of the data model\'s measures.',
        });
        return;
    }
    const pickError = pickErrors(value.pick);
    if (pickError) ctx.pushE({ code: 'binding.measures_invalid', severity: 'error', path: `${path}.pick`, message: `A measures binding: ${pickError}.`, hint: 'Use pick: { row: "first", column: "<measure key or by column>" }, or leave pick out.' });
    const query = compilable(value, path, checkFormula);
    if (ctx.dataMeasureModel === undefined || ctx.dataMeasureModel === null) return;
    try {
        const { columns } = compileMeasureQuery(ctx.dataMeasureModel, query, { role: 'owner', viewer: {} });
        if (!pickError) checkPickColumn(value.pick, columns.map((c) => c.key), path, ctx);
    } catch (err) {
        const e = err as { code?: unknown; message?: unknown; status?: unknown };
        if (e.status !== 422) throw err;
        const unknown = e.code === 'unknown_measure';
        pushDataRef(ctx, {
            code: unknown ? 'binding.unknown_measure' : 'binding.measures_invalid',
            severity: 'error',
            path,
            message: `A measures binding: ${String(e.message)}.`,
            hint: unknown ? knownMeasuresHint(ctx.dataMeasureModel) : 'Change the binding so the measure query reads.',
        });
    }
}

// ---- a chart on measures: its axis and series name columns of the answer -------------------------

type ChartCtx = Ctx & { pushW(rec: Finding): void; dataMeasureDatasets?: Map<string, Record<string, unknown>> | null; partialChartsAsWarnings?: boolean };

/** The measure query a chart's source reads: a measures binding, or a saved dataset that reads measures. */
function chartQuery(source: unknown, ctx: ChartCtx): { query: Record<string, unknown>; what: string } | null {
    if (!isObject(source)) return null;
    if (source.kind === 'measures') {
        if (!Array.isArray(source.measures) || !source.measures.length || !source.measures.every(isEntry)) return null;
        return { query: compilable(source, '', () => {}), what: 'measures binding' };
    }
    if (source.kind === 'dataset' && typeof source.datasetId === 'string') {
        const read = ctx.dataMeasureDatasets?.get(source.datasetId);
        if (!read) return null;
        const { params, ...rest } = read;
        // A calculation's parameters by name; a declared list only names them (their defaults stand).
        return { query: { ...rest, ...(isObject(params) ? { params } : {}) }, what: 'saved dataset' };
    }
    return null;
}

type AnswerColumn = { key: string; kind: string };

/** The columns the query answers, as the owner reads them; null when it does not compile (the binding check names that). */
function answerColumns(model: unknown, query: Record<string, unknown>): AnswerColumn[] | null {
    try {
        return compileMeasureQuery(model, query, { role: 'owner', viewer: {} }).columns;
    } catch {
        return null;
    }
}

const keysOf = (columns: AnswerColumn[], kind?: string): string[] => columns.filter((col) => !kind || col.kind === kind).map((col) => col.key);

/** The axis (only where the answer is split) and the series that name no column of the answer. */
function missingColumns(xKey: unknown, series: unknown[], columns: AnswerColumn[], path: string): { at: string; name: string; axis: boolean }[] {
    const all = keysOf(columns);
    const missing: { at: string; name: string; axis: boolean }[] = [];
    if (keysOf(columns, 'by').length && typeof xKey === 'string' && xKey && !all.includes(xKey)) missing.push({ at: `${path}.props.xKey`, name: xKey, axis: true });
    series.forEach((s, i) => {
        const name = isObject(s) ? s.key : undefined;
        if (typeof name === 'string' && name && !all.includes(name)) missing.push({ at: `${path}.props.series[${i}].key`, name, axis: false });
    });
    return missing;
}

/**
 * A chart whose source reads measures draws only the columns the read answers: an axis or a
 * series on a name it does not answer leaves the chart empty, without a word on the screen. A
 * builder that bound a period comparison to guessed column names closed its turn on "the app is
 * in order" over such an empty chart; the check names it, with the columns there are. An error
 * for the builder and the publish check, a warning on a person's draft save (pushDataRef), and a
 * warning at publication for a chart that still draws (its axis holds, a series has data).
 */
export function checkMeasureChart(type: unknown, props: Record<string, unknown>, path: string, ctx: ChartCtx): void {
    if (type !== 'chart' || ctx.dataMeasureModel === undefined || ctx.dataMeasureModel === null) return;
    const read = chartQuery(props.source, ctx);
    if (!read) return;
    const columns = answerColumns(ctx.dataMeasureModel, read.query);
    if (!columns) return;
    const byKeys = keysOf(columns, 'by');
    const series = Array.isArray(props.series) ? props.series : [];
    const missing = missingColumns(props.xKey, series, columns, path);
    // The chart still draws something: its axis holds and a series has data. At publication that
    // is a warning (a person published a chart with one line too few); for the builder an error.
    const stillDraws = !missing.some((m) => m.axis) && missing.length < series.length;
    const soft = stillDraws && ctx.partialChartsAsWarnings === true;
    for (const m of missing) {
        const rec: Finding = {
            code: 'chart.measure_column_unknown',
            severity: soft ? 'warning' : 'error',
            path: m.at,
            message: `The chart reads "${m.name}", which its ${read.what} does not answer: the chart stays empty.`,
            hint: `Its columns: ${byKeys.length ? `split ${byKeys.join(', ')} (for xKey); ` : ''}measures ${keysOf(columns, 'measure').join(', ')} (for series[].key).`,
            // What a person reads in the save and publication lists, in their language.
            msg: { key: 'studio_measures.chart_column_gone', values: { name: m.name, columns: keysOf(columns).join(', ') } },
        };
        if (soft) ctx.pushW(rec);
        else pushDataRef(ctx, rec);
    }
}
