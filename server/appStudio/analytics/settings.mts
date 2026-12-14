/** Shape and reference checks for saved steps. No runtime, viewer or database dependencies. */
import { analysisSchema, columns } from './options.mts';
import { parseOptions } from './engine.mts';
import { AnalysisError, isRow, missing, numeric, refuse, type Row } from './values.mts';

type Resolve = (binding: unknown) => unknown;
type Finding = { code: string; path: string; message: string; hint: string; severity: string };
type Validation = {
    pushE: (f: Finding) => void; pushW: (f: Finding) => void; dataRefsAsWarnings?: boolean;
    dataTables?: Map<string, Set<string>> | null;
};

const optionNames = new Set(analysisSchema.options.flatMap((schema) => Object.keys(schema.shape)));
const supported = new Set(['static', 'field', 'formula']);
const recordKeys = new Set(['kind', 'tableId', 'filter', 'match']);

export function sourceOf(step: Row): Row {
    const source = step.source;
    if (isRow(source) && typeof source.kind === 'string') {
        if (supported.has(source.kind)) return source;
        if (source.kind === 'records' && typeof source.tableId === 'string' && source.tableId &&
            (source.filter === undefined || Array.isArray(source.filter)) && Object.keys(source).every((k) => recordKeys.has(k))) return source;
    }
    return refuse('analysis_source', 'Select a records binding with optional filters and no paging, or bind an array of rows.');
}

export function settings(step: Row, resolve?: Resolve) {
    const options = Object.fromEntries(Object.entries(step).filter(([k, v]) => optionNames.has(k) && v !== undefined));
    for (const key of ['capacity', 'scenario']) {
        const binding = options[key];
        if (binding === undefined) continue;
        if (!isRow(binding) || !supported.has(String(binding.kind))) refuse('analysis_binding', 'Bind a static value, a field or a formula.');
        if (!resolve && binding.kind !== 'static') {
            if (key === 'capacity') options.capacity = 0;
            else delete options.scenario;
            continue;
        }
        const value = resolve ? resolve(binding) : binding.value;
        if (missing(value)) refuse('analysis_input', 'Supply a value for the analysis input.');
        options[key] = key === 'capacity' ? numeric(value) : value;
    }
    return parseOptions(options);
}

/** Apply the same mapping rules at publish time, without evaluating formulas or reading rows. */
export function checkAnalysis(step: Row, path: string, ctx: Validation) {
    try {
        const source = sourceOf(step);
        const opts = settings(step);
        const known = source.kind === 'records' && ctx.dataTables?.get(String(source.tableId));
        const unknown = known && columns(opts).find((key) => !known.has(key));
        if (unknown) refuse('analysis_field', 'A mapped column is missing from this table. Check the column names.');
    } catch (e) {
        if (!(e instanceof AnalysisError)) throw e;
        const finding = { code: 'action.' + e.code, path, message: e.message, hint: 'Check the source and settings in Data → Analysis.' };
        if (ctx.dataRefsAsWarnings) ctx.pushW({ ...finding, severity: 'warning' });
        else ctx.pushE({ ...finding, severity: 'error' });
    }
}
