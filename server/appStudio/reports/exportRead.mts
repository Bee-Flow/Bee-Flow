/**
 * The read an export runs: the visual's own read and nothing wider. The client sends the read the
 * visual makes on its screen (its binding resolved for the person: the values of its formulas, the
 * filters of the screen, the level a chart is drilled to); this module holds it against the
 * visual's definition and answers the read to run, or null when the read asks for more.
 *
 *   ownExportRead(node, sent)   the read to run, or null
 *
 * What the client may bring itself:
 *   - `context`: the filters of the screen (a list of clauses; each narrows the read, the server's
 *     measure context compiles them under the person's access);
 *   - the value of each formula in the visual's filters and parameters, and the leaving out of a
 *     clause whose formula is unset (the screen does the same);
 *   - on a chart that drills, one of its drill levels as the split;
 *   - for the rows behind a number: which of the chart's measures, and the point that was clicked (`at`).
 * Everything else must be the visual's own: its measures, its splits, its sort, limit, range and
 * top N; a matrix its layout and totals. The rows behind a number only for a chart over measures
 * (the visual that offers them, goLive/reachInputs.mts reportReads). Pure.
 */

import { isObject, type Obj } from '../goLive/defWalk.mts';
import { measureEntryKeys } from '../../core/dataEngine/measures/measureEntry.mts';

const stable = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (isObject(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);
const isFormula = (v: unknown): boolean => isObject(v) && v.kind === 'formula';

/** True when a formula sits anywhere under `v`. */
function holdsFormula(v: unknown): boolean {
    if (isFormula(v)) return true;
    if (Array.isArray(v)) return v.some(holdsFormula);
    return isObject(v) && Object.values(v).some(holdsFormula);
}

/** True when `sent` is `authored` with its formulas resolved to values. */
function resolvedFrom(authored: unknown, sent: unknown): boolean {
    if (isFormula(authored)) return !holdsFormula(sent);
    if (isObject(authored) && authored.kind === 'static' && same(sent, authored.value)) return true;
    if (Array.isArray(authored)) return Array.isArray(sent) && listResolvedFrom(authored, sent);
    if (!isObject(authored)) return same(authored, sent);
    if (!isObject(sent)) return false;
    for (const key of new Set([...Object.keys(authored), ...Object.keys(sent)])) {
        if (!Object.hasOwn(authored, key)) return false;
        // A value whose formula is unset is left out of the read.
        if (!Object.hasOwn(sent, key)) { if (holdsFormula(authored[key])) continue; return false; }
        if (!resolvedFrom(authored[key], sent[key])) return false;
    }
    return true;
}

/** True when `sent` is `authored` resolved, in order, where an entry that holds a formula may have been left out. */
function listResolvedFrom(authored: unknown[], sent: unknown[]): boolean {
    let j = 0;
    for (const entry of authored) {
        if (j < sent.length && resolvedFrom(entry, sent[j])) j += 1;
        else if (!holdsFormula(entry)) return false;
    }
    return j === sent.length;
}

/** The filters of the screen: a list of clauses, or nothing. */
const contextOk = (v: unknown): boolean => v === undefined || (Array.isArray(v) && v.every(isObject));

/** Only these keys, each present or not. */
const onlyKeys = (read: Obj, keys: readonly string[]): boolean => Object.keys(read).every((k) => keys.includes(k));

/** A drill level of a chart as a split: a date at a level, or a path. */
function levelEntryOf(level: unknown): Obj | null {
    if (!isObject(level)) return null;
    if (typeof level.date === 'string' && typeof level.level === 'string') return { date: level.date, level: level.level };
    return typeof level.path === 'string' ? { path: level.path } : null;
}

/** The split the read may have: the visual's own, or one of the levels of a chart that drills (under the column name of its own split). */
function splitOk(props: Obj, binding: Obj, by: unknown): boolean {
    if (same(by, binding.by)) return true;
    const levels = (Array.isArray(props.drill) ? props.drill : []).map(levelEntryOf).filter((l): l is Obj => l !== null);
    if (levels.length < 2 || !Array.isArray(by) || by.length !== 1 || !isObject(by[0])) return false;
    const { as, ...entry } = by[0];
    return (as === undefined || typeof as === 'string') && levels.some((l) => same(l, entry));
}

/** The parts every read over a measures binding resolves: its filters and its parameters. */
function resolvedParts(binding: Obj, sent: Obj): boolean {
    const filters = Array.isArray(binding.filters) ? binding.filters : [];
    const sentFilters = sent.filters === undefined ? [] : sent.filters;
    if (!Array.isArray(sentFilters) || !listResolvedFrom(filters, sentFilters)) return false;
    if (sent.params === undefined) return binding.params === undefined || !isObject(binding.params) || Object.values(binding.params).every(holdsFormula);
    return isObject(binding.params) && resolvedFrom(binding.params, sent.params);
}

const MEASURES_KEYS = ['kind', 'measures', 'by', 'filters', 'params', 'sort', 'limit', 'range', 'topN', 'context'] as const;
const ROWS_KEYS = ['kind', 'measure', 'by', 'at', 'filters', 'context', 'range'] as const;
const MATRIX_KEYS = ['kind', 'measures', 'rows', 'columns', 'totals', 'subtotals', 'context'] as const;

/** The measures binding a visual reads, or null. */
function bindingOf(props: Obj): Obj | null {
    const source = props.source ?? props.value;
    return isObject(source) && source.kind === 'measures' ? source : null;
}

function ownMeasuresRead(props: Obj, sent: Obj): boolean {
    const binding = bindingOf(props);
    if (!binding || !onlyKeys(sent, MEASURES_KEYS)) return false;
    if (!same(sent.measures, binding.measures) || !splitOk(props, binding, sent.by)) return false;
    if (!['sort', 'limit', 'range', 'topN'].every((k) => same(sent[k], binding[k]))) return false;
    return resolvedParts(binding, sent);
}

function ownRowsRead(node: Obj, props: Obj, sent: Obj): boolean {
    const binding = bindingOf(props);
    if (node.type !== 'chart' || !binding || !onlyKeys(sent, ROWS_KEYS)) return false;
    if (typeof sent.measure !== 'string' || !measureEntryKeys(binding.measures).includes(sent.measure)) return false;
    if (sent.by !== undefined && !splitOk(props, binding, sent.by)) return false;
    if (sent.at !== undefined && !isObject(sent.at)) return false;
    return same(sent.range, binding.range) && resolvedParts({ ...binding, params: undefined }, { ...sent, params: undefined });
}

function ownMatrixRead(props: Obj, sent: Obj): boolean {
    if (!Array.isArray(props.matrixMeasures) || !props.matrixMeasures.length || !onlyKeys(sent, MATRIX_KEYS)) return false;
    return same(sent.measures, props.matrixMeasures) && same(sent.rows, props.matrixRows ?? []) && same(sent.columns, props.matrixColumns ?? [])
        && (sent.totals === undefined || sent.totals === (props.showTotals !== false))
        && (sent.subtotals === undefined || sent.subtotals === (props.subtotals === true));
}

/** The read to run for an export of `node`: `sent` when it is the visual's own read, else null. */
export function ownExportRead(node: Obj, sent: unknown): Obj | null {
    if (!isObject(sent) || !contextOk(sent.context)) return null;
    const props = isObject(node.props) ? node.props : {};
    const own = sent.kind === 'measures' ? ownMeasuresRead(props, sent)
        : sent.kind === 'measureRows' ? ownRowsRead(node, props, sent)
            : sent.kind === 'measureMatrix' ? ownMatrixRead(props, sent)
                : false;
    if (!own) return null;
    // The matrix's totals as the visual has them, whatever the client left out.
    return sent.kind === 'measureMatrix' ? { ...sent, totals: props.showTotals !== false, subtotals: props.subtotals === true } : { ...sent };
}
