/**
 * The report context of a screen as plain data, and what a visual makes of it. Pure: no React, no
 * imports, so the phone's runtime holds a byte-for-byte copy (scripts/shared-mirror.manifest.json).
 *
 * A screen that works as a report keeps its filters in `ui.filters.<screenId>`, one entry per
 * control of its filter bar and one per chart whose bar a person clicked:
 *
 *   { key, name, source, skip?, value, context: [{ name?, path, op, value } | { path, op:'between', from?, to? }
 *                                                | { path, relative } | { date, level, value }] }
 *
 * `context` is what the server reads (core/dataEngine/measures/measureContext.mts); `value` is what
 * the control shows and what a formula reads. A visual sends every entry except its own (a chart
 * that was clicked keeps all its bars) and except the entries whose source leaves it out
 * (`skip`, from the source's `interactions`). Drilling a chart down is the same thing seen from one
 * chart: the levels it passed become filters of that chart alone (`ui.drill.<nodeId>`).
 */

export type ContextClause = Record<string, unknown>;

/** One filter of a screen as the `ui` root holds it. */
export interface ReportFilter {
    key: string;
    /** What the control or the clicked bar is called: a visual that cannot follow the filter says it by this name. */
    name: string;
    /** The node that set it (a filter bar, or a chart for a cross-filter). */
    source: string;
    /** Nodes this filter does not apply to (the source's `interactions` with mode none). */
    skip?: string[];
    value: unknown;
    context: ContextClause[];
}

/** A level a chart can be drilled to: a date at a level, or a path. */
export interface DrillLevel { date?: string; level?: string; path?: string }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The filters of a screen that apply to the node `ownerId` (every filter when it is unknown), sorted by key so the cache key is steady. */
export function contextFor(filters: Readonly<Record<string, ReportFilter>> | undefined | null, ownerId: string | null): ContextClause[] {
    if (!isObject(filters)) return [];
    const out: ContextClause[] = [];
    for (const key of Object.keys(filters).sort()) {
        const f = filters[key];
        if (!f || !Array.isArray(f.context)) continue;
        if (ownerId && (f.source === ownerId || (Array.isArray(f.skip) && f.skip.includes(ownerId)))) continue;
        out.push(...f.context);
    }
    return out;
}

/** The name of the column a `by` entry fills in the answer (the server's naming). */
export function byAlias(entry: unknown): string {
    if (!isObject(entry)) return '';
    if (typeof entry.as === 'string' && entry.as) return entry.as;
    if (typeof entry.date === 'string') return `${entry.date}_${String(entry.level)}`;
    const path = typeof entry.path === 'string' ? entry.path : typeof entry.field === 'string' ? entry.field : '';
    return path.split('.').join('_');
}

/** The clause that picks one value of a `by` entry: a period of a date, or a field equal to the value. */
export function clauseForBy(entry: unknown, value: unknown, name: string): ContextClause | null {
    if (!isObject(entry)) return null;
    if (typeof entry.date === 'string') return typeof entry.level === 'string' && value !== null && value !== undefined ? { name, date: entry.date, level: entry.level, value } : null;
    const path = typeof entry.path === 'string' ? entry.path : typeof entry.field === 'string' ? entry.field : '';
    if (!path) return null;
    return value === null || value === undefined ? { name, path, op: 'isNull' } : { name, path, op: 'eq', value };
}

/** A drill level as a `by` entry. */
function levelEntry(level: DrillLevel): Record<string, unknown> {
    return typeof level.date === 'string' ? { date: level.date, level: level.level } : { path: level.path };
}

/** The levels of a chart that can be drilled: a list of at least two, each a date at a level or a path. */
export function drillLevels(value: unknown): DrillLevel[] {
    if (!Array.isArray(value)) return [];
    const levels = value.filter((l): l is DrillLevel => isObject(l) && ((typeof l.date === 'string' && typeof l.level === 'string') || typeof l.path === 'string'));
    return levels.length >= 2 ? levels : [];
}

/** The depth a chart is drilled to: how many levels it passed, never past its last level. */
export function drillDepth(levels: readonly DrillLevel[], steps: readonly unknown[] | undefined): number {
    return Math.min(Array.isArray(steps) ? steps.length : 0, Math.max(0, levels.length - 1));
}

/** The choices already made on the way to a point, without unrelated screen filters. */
export function drillContext(levels: readonly DrillLevel[], steps: readonly unknown[] | undefined, labels: readonly string[] = []): ContextClause[] {
    const depth = drillDepth(levels, steps);
    const context: ContextClause[] = [];
    for (let i = 0; i < depth; i += 1) {
        const level = levels[i];
        if (!level) continue;
        const clause = clauseForBy(levelEntry(level), (steps as unknown[])[i], labels[i] ?? String(level.path ?? level.date));
        if (clause) context.push(clause);
    }
    return context;
}

/** What a drilled chart reads: its split is the level it stands on, and the values it passed filter it. */
export function drilledBinding<B extends Record<string, unknown>>(binding: B, levels: readonly DrillLevel[], steps: readonly unknown[] | undefined, labels: readonly string[] = []): B {
    const top = levels[0];
    if (levels.length < 2 || !top) return binding;
    const depth = drillDepth(levels, steps);
    const context = drillContext(levels, steps, labels);
    const own = Array.isArray(binding.context) ? binding.context as ContextClause[] : [];
    // The column keeps the name of the chart's own split, so its x axis keeps reading it on every level.
    const first = Array.isArray(binding.by) ? binding.by[0] : null;
    const as = byAlias(first) || byAlias(levelEntry(top));
    return { ...binding, by: [{ ...levelEntry(levels[depth] ?? top), as }], ...(context.length || own.length ? { context: [...own, ...context] } : {}) };
}

/** The binding with the screen's filters added (and none when there are none, so an unfiltered key stays what it was). */
export function withContext<B extends Record<string, unknown>>(binding: B, clauses: readonly ContextClause[]): B {
    if (!clauses.length) return binding;
    const own = Array.isArray(binding.context) ? binding.context as ContextClause[] : [];
    return { ...binding, context: [...own, ...clauses] };
}

/** The key of a filter bar's control in the filters of a screen: its name, so a screen opened by a drill-through shows it in its own bar. */
export const barKey = (name: string): string => `bar:${name}`;

/** What a visual says it is filtered by, besides the filter bar: the clicks on other charts and a drill-through, as "name: value". */
export function appliedNotes(filters: Readonly<Record<string, ReportFilter>> | undefined | null, ownerId: string | null): string[] {
    if (!isObject(filters)) return [];
    const out: string[] = [];
    for (const key of Object.keys(filters).sort()) {
        const f = filters[key];
        if (!f || !(key.startsWith('xf:') || key.startsWith('dt:'))) continue;
        if (ownerId && (f.source === ownerId || (Array.isArray(f.skip) && f.skip.includes(ownerId)))) continue;
        out.push(`${f.name}: ${String(f.value ?? '')}`);
    }
    return out;
}

/** The relative periods a filter bar offers, in the order it lists them (the server's own words, calendarTable.mts). */
export const RELATIVE_PERIODS: readonly string[] = Object.freeze([
    'today', 'yesterday', 'last7Days', 'last30Days', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'thisQuarter', 'lastQuarter', 'last12Months', 'thisYear', 'lastYear',
]);

type Field = { name: string; label?: string | null; type?: string; path?: string | null };

/** The clauses one kind of control stands for, from its value (empty: the control holds nothing). */
const CLAUSES_OF: Readonly<Record<string, (name: string, path: string, value: unknown) => ContextClause[]>> = {
    dimension: (name, path, value) => {
        const values = Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && v !== '') : [];
        if (!values.length) return [];
        return [values.length === 1 ? { name, path, op: 'eq', value: values[0] } : { name, path, op: 'in', value: values }];
    },
    dateRange: (name, path, value) => {
        const range = isObject(value) ? value : null;
        const from = range && typeof range.from === 'string' ? range.from : '';
        const to = range && typeof range.to === 'string' ? range.to : '';
        return from || to ? [{ name, path, op: 'between', ...(from ? { from } : {}), ...(to ? { to } : {}) }] : [];
    },
    relativeDate: (name, path, value) => (typeof value === 'string' && RELATIVE_PERIODS.includes(value) ? [{ name, path, relative: value }] : []),
    select: (name, path, value) => (typeof value === 'string' && value ? [{ name, path, op: 'eq', value }] : []),
    toggle: (name, path, value) => (value === true ? [{ name, path, op: 'eq', value: true }] : []),
    date: (name, path, value) => (typeof value === 'string' && value ? [{ name, path, op: 'between', from: value, to: value }] : []),
};

/** A control of a filter bar as the entry it adds to the filters of the screen (null: the control holds nothing, or filters nothing of a report). */
export function filterFromField(field: Field, value: unknown, source: string): ReportFilter | null {
    const path = typeof field.path === 'string' ? field.path : '';
    const clausesOf = path && field.type && Object.hasOwn(CLAUSES_OF, field.type) ? CLAUSES_OF[field.type] : undefined;
    const context = clausesOf ? clausesOf(field.label || field.name, path, value) : [];
    return context.length ? { key: barKey(field.name), name: field.label || field.name, source, value, context } : null;
}
