// @typecheck strict
/**
 * Translate field choices into native filter controls and report levels. Both the
 * editor and the builder use these functions. Values come from the viewer at run
 * time. Field names and user text never become executable formula text.
 * @typedef {import('./dashboard.mjs').Column} Column
 * @typedef {import('./dashboard.mjs').Table} Table
 * @typedef {import('./dashboard.mjs').Dashboard} Dashboard
 * @typedef {import('./dashboard.mjs').Part} Part
 */

export const DASHBOARD_FILTERS = 4;
const DATES = new Set(['date', 'datetime']);

/** @param {Column} field */
export const isDateColumn = (field) => DATES.has(field.type);

/** @param {Column} field */
export function canFilter(field) {
    return !field.computed && ['date', 'datetime', 'text', 'select', 'bool'].includes(field.type);
}

/** A drill changes the split of the chart. The same date key means month to day.
 * @param {Table} table @param {Dashboard} spec @returns {Column[]}
 */
export function drillFields(table, spec) {
    if (!spec.measures?.length || !spec.groupBy) return [];
    const metrics = table.metrics?.filter((m) => spec.measures?.includes(m.key)) ?? [];
    return table.fields.filter((f) => {
        if (!canFilter(f)) return false;
        if (!isDateColumn(f)) return f.key !== spec.groupBy;
        if (f.key === spec.groupBy) return metrics.every((m) => !m.grain || m.grain === 'day');
        return !metrics.some((m) => m.grain === 'quarter' || m.grain === 'year');
    });
}

/** @param {Table} table @param {Dashboard} spec */
export function interactionIssue(table, spec) {
    const keys = spec.filters;
    if (keys !== undefined) {
        if (!Array.isArray(keys) || keys.length > DASHBOARD_FILTERS || new Set(keys).size !== keys.length) return 'filters';
        const available = new Set(table.fields.filter(canFilter).map((f) => f.key));
        if (keys.some((key) => !available.has(key))) return 'filters';
    }
    if (spec.relativePeriod !== undefined && typeof spec.relativePeriod !== 'boolean') return 'relativePeriod';
    if (spec.relativePeriod && !(spec.measures && table.fields.some((f) => keys?.includes(f.key) && isDateColumn(f)))) return 'relativePeriod';
    if (spec.drillBy !== undefined && !drillFields(table, spec).some((f) => f.key === spec.drillBy)) return 'drillBy';
    return null;
}

/** @param {Column} field @param {boolean} day */
function level(field, day) {
    return isDateColumn(field) ? { date: field.key, level: day ? 'day' : 'month' } : { path: field.key };
}

/** @param {Table} table @param {Dashboard} spec */
export function drillPath(table, spec) {
    const first = table.fields.find((f) => f.key === spec.groupBy);
    const second = table.fields.find((f) => f.key === spec.drillBy);
    return first && second ? [level(first, false), level(second, first.key === second.key)] : [];
}

/** Identifiers are scoped to the screen and field. A reorder keeps the same name.
 * @param {string} screenId @param {string} key
 */
function controlName(screenId, key) {
    const text = JSON.stringify([screenId, key]);
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
    return 'dash_' + key.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40) + '_' + hash.toString(36);
}

/** Select options are table metadata. Unknown choices fall back to typing.
 * @param {Column} field
 */
function choices(field) {
    if (!Array.isArray(field.options)) return [];
    return field.options.flatMap((opt) => {
        const option = opt && typeof opt === 'object' ? opt : {};
        const value = typeof opt === 'string' ? opt : 'value' in option ? option.value : null;
        const label = 'label' in option ? option.label : null;
        if (!value || typeof value !== 'string' || value.length > 200) return [];
        return [{ value, label: typeof label === 'string' ? label.slice(0, 200) : value }];
    });
}

/** @param {Column} field @param {Dashboard} spec @param {string} screenId */
function control(field, spec, screenId) {
    const common = { name: controlName(screenId, field.key), label: (field.name || field.key).slice(0, 120), path: field.key };
    if (isDateColumn(field)) return { ...common, type: spec.relativePeriod ? 'relativeDate' : 'dateRange' };
    if (spec.measures) return { ...common, type: 'dimension', measure: spec.measures[0] };
    if (field.type === 'bool') return { ...common, type: 'toggle' };
    const options = field.type === 'select' ? choices(field) : [];
    return options.length ? { ...common, type: 'select', options } : { ...common, type: 'search' };
}

/** @param {Column} field @param {ReturnType<typeof control>} input */
function rulesFor(field, input) {
    const ref = 'vars.filters.' + input.name;
    /** @param {string} op @param {string} expr */
    const rule = (op, expr) => ({ field: field.key, op, value: { kind: 'formula', expr } });
    if (input.type !== 'dateRange') return [rule(input.type === 'search' ? 'contains' : 'eq', ref)];
    // Send a calendar date, so the database resolves the exclusive midnight
    // in the app's time zone. dateAdd alone would send midnight in UTC.
    const end = field.type === 'datetime'
        ? rule('lt', ref + '.to ? formatDate(dateAdd(' + ref + '.to, 1, "day"), "YYYY-MM-DD") : null')
        : rule('lte', ref + '.to');
    return [rule('gte', ref + '.from'), end];
}

/** @param {Table} table @param {Dashboard} spec @param {string} screenId */
export function dashboardControls(table, spec, screenId) {
    const fields = (spec.filters ?? []).flatMap((key) => table.fields.find((f) => f.key === key) ?? []);
    const controls = fields.map((f) => control(f, spec, screenId));
    const filters = spec.measures ? [] : fields.flatMap((f, i) => rulesFor(f, controls[i]));
    return { filters, props: { target: spec.measures ? 'screen' : 'variables', fields: controls }, drill: drillPath(table, spec) };
}

/** Only applied to freshly generated components. Hand-authored bindings are never rewritten here.
 * @param {Part[]} parts @param {Table} table @param {Dashboard} spec @param {string} screenId
 */
export function withInteractions(parts, table, spec, screenId) {
    const { filters, props, drill } = dashboardControls(table, spec, screenId);
    if (props.fields.length) parts.splice(1, 0, { type: 'filter_bar', tempId: 'filters', style: { span: 12 }, props });
    for (const part of parts) {
        if (part.type === 'chart' && drill.length) part.props.drill = drill;
        const key = part.type === 'stat' ? 'value' : 'source';
        const source = part.props[key];
        if (filters.length && source && typeof source === 'object') part.props[key] = { ...source, filter: filters };
    }
    return parts;
}
