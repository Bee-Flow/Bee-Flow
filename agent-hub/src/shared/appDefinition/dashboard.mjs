// @typecheck strict
/**
 * A starting screen over one table, used by the editor and app_add_screen. Only descriptors
 * cross the boundary. The runtime reads the rows and grouped totals as the signed-in viewer.
 * Every component remains editable, and changing the recipe never alters a saved screen.
 *
 * @typedef {{key: string, type: string, name?: string, computed?: unknown, labelKey?: string, options?: unknown[]}} Column
 * @typedef {{key?: string, type?: string, relation?: unknown, computed?: unknown}} ModelField
 * @typedef {{id?: string, source?: unknown, layer?: unknown, fields?: ModelField[]}} ModelTable
 * @typedef {{key: string, name?: string, grain?: string}} Metric
 * @typedef {{id: string, name?: string, fields: Column[], layer?: string, metrics?: Metric[]}} Table
 * @typedef {{count?: string, total?: string, average?: string, chart?: string, empty?: string}} Labels
 * @typedef {'bars'|'columns'|'area'|'line'} Chart
 * @typedef {'split'|'stacked'} Layout
 * @typedef {'split'|'banner'|'spotlight'} Heading
 * @typedef {'panels'|'plain'} Framing
 * @typedef {{value?: string, groupBy?: string, columns?: string[], measures?: string[], filters?: string[], relativePeriod?: boolean, drillBy?: string, currency?: string, labels?: Labels, chart?: Chart, layout?: Layout, heading?: Heading, framing?: Framing}} Dashboard
 * @typedef {{type: string, tempId: string, props: Record<string, unknown>, style: {span: number, height?: string}}} Part
 */

import { interactionIssue, withInteractions } from './dashboardInteractions.mjs';

export const DASHBOARD_COLUMNS = 12;
export const DASHBOARD_MEASURES = 3;
/** @type {readonly Layout[]} */
export const DASHBOARD_LAYOUTS = ['split', 'stacked'];
/** @type {readonly Heading[]} */
export const DASHBOARD_HEADINGS = ['split', 'banner', 'spotlight'];
/** @type {readonly Framing[]} */
export const DASHBOARD_FRAMES = ['panels', 'plain'];
/** @param {Framing} [framing] */
export function dashboardFrame(framing) {
    return { framed: framing !== 'plain' };
}
/** @type {readonly Chart[]} */
export const DASHBOARD_CHARTS = ['bars', 'columns', 'area', 'line'];
const DIMENSIONS = new Set(['text', 'select', 'date', 'datetime', 'bool']);
const DATES = new Set(['date', 'datetime']);

/**
 * Use only an explicitly configured label of a local, single-valued relation, never
 * fields supplied in the tool arguments. Authorisation is applied at read time.
 * @param {ModelField} field @param {ModelTable[]} tables
 */
function displayKey(field, tables) {
    if (field.type !== 'relation' || !field.relation || typeof field.relation !== 'object') return;
    const ref = /** @type {{table?: string, many?: boolean, displayField?: string}} */ (field.relation);
    if (!ref.table || !ref.displayField || ref.many) return;
    const target = tables.find((t) => t.id === ref.table);
    if (!target || target.source || target.layer === 'raw') return;
    const label = target.fields?.find((f) => f.key === ref.displayField);
    if (label && !label.computed && ['text', 'number', 'select', 'autonumber'].includes(label.type || '')) return label.key;
}

/** @template {ModelField} Field
 * @param {Field[]} fields @param {ModelTable[]} tables
 * @returns {(Field & {labelKey?: string})[]}
 */
export function dashboardFields(fields, tables) {
    return fields.map((f) => ({ ...f, labelKey: displayKey(f, tables) }));
}

/**
 * The engine expands up to five links. Without a pick it selects just the display field.
 * Leave ambiguous aliases alone so an existing field can never be overwritten.
 * @param {{key?: string, labelKey?: string}[]} fields @param {string[]} keys
 */
export function displayExpansions(fields, keys) {
    const all = new Map(fields.map((f) => [f.key, f]));
    const expand = keys.filter((key) => all.get(key)?.labelKey && !all.has(key + '_record')
        && /^[A-Za-z][A-Za-z0-9_]{0,55}$/.test(key)).slice(0, 5).map((field) => ({ field }));
    return expand.length ? { expand } : {};
}

/** @param {Column | undefined} field @returns {Chart[]} */
export function dashboardCharts(field) {
    if (!field || !canGroup(field)) return [];
    return DATES.has(field.type) ? ['area', 'line'] : ['bars', 'columns'];
}

/** @param {Column} field */
export const canGroup = (field) => !field.computed && (DIMENSIONS.has(field.type) || (field.type === 'relation' && !!field.labelKey));

/** @param {Column} field */
export const canSum = (field) => !field.computed && field.type === 'number';

/** @param {Column} field */
export const canDisplay = (field) => !['file', 'json', 'richtext'].includes(field.type ?? '');

/** Base measures on this table that do not need app-specific parameters.
 * @param {{id?: string, key?: string, layer?: string, source?: unknown}} table
 * @param {unknown} measures
 * @returns {Metric[]}
 */
export function dashboardMetrics(table, measures) {
    if (!Array.isArray(measures) || table.layer === 'raw' || table.source != null) return [];
    return measures.flatMap((m) => {
        if (!m?.key || typeof m.key !== 'string' || m.calc || m.params?.length) return [];
        if (!m.table || (m.table !== table.id && m.table !== table.key)) return [];
        return [{ key: m.key, name: m.name, grain: m.grain }];
    });
}

/** @param {Column} field @param {Metric[]} metrics */
export function canSplitReport(field, metrics) {
    if (!canGroup(field) || field.type === 'relation') return false;
    return !DATES.has(field.type) || !metrics.some((m) => m.grain === 'quarter' || m.grain === 'year');
}

/** @param {Table} table @param {Dashboard} spec @returns {Metric[]} */
function selectedMetrics(table, spec) {
    const available = new Map((table.metrics || []).map((m) => [m.key, m]));
    return (spec.measures || []).flatMap((key) => available.get(key) ?? []);
}

/** @param {Table} table @param {Dashboard} spec */
function reportIssue(table, spec) {
    const keys = spec.measures;
    if (!Array.isArray(keys) || !keys.length || keys.length > DASHBOARD_MEASURES || new Set(keys).size !== keys.length) return 'measures';
    const metrics = selectedMetrics(table, spec);
    if (metrics.length !== keys.length || spec.columns !== undefined || spec.value || spec.currency) return 'measures';
    if (spec.groupBy && !table.fields.some((f) => f.key === spec.groupBy && canSplitReport(f, metrics))) return 'groupBy';
    return presentationIssue(table, spec);
}

/** @param {Table} table @param {unknown} columns */
function validColumns(table, columns) {
    if (!Array.isArray(columns) || !columns.length || columns.length > DASHBOARD_COLUMNS) return false;
    const fields = new Set(table.fields.filter(canDisplay).map((f) => f.key));
    return new Set(columns).size === columns.length && columns.every((k) => fields.has(k));
}

/** @param {Table} table @param {Dashboard} spec */
export function dashboardIssue(table, spec) {
    if (!table?.id || table.layer === 'raw' || !Array.isArray(table.fields)) return 'tableId';
    if (spec?.measures !== undefined) return reportIssue(table, spec);
    return fieldIssue(table, spec);
}

/** @param {Table} table @param {Dashboard} spec */
function fieldIssue(table, spec) {
    if (!validColumns(table, spec?.columns)) return 'columns';
    if (spec.value && !table.fields.some((f) => f.key === spec.value && canSum(f))) return 'value';
    if (spec.groupBy && !table.fields.some((f) => f.key === spec.groupBy && canGroup(f))) return 'groupBy';
    if (spec.currency && (!spec.value || typeof spec.currency !== 'string' || !/^[A-Z]{3}$/.test(spec.currency))) return 'currency';
    return presentationIssue(table, spec);
}

/** @param {Table} table @param {Dashboard} spec */
function presentationIssue(table, spec) {
    if (spec.framing !== undefined && !DASHBOARD_FRAMES.includes(spec.framing)) return 'framing';
    if (spec.heading !== undefined && !DASHBOARD_HEADINGS.includes(spec.heading)) return 'heading';
    if (spec.layout !== undefined && !DASHBOARD_LAYOUTS.includes(spec.layout)) return 'layout';
    const group = table.fields.find((f) => f.key === spec.groupBy);
    if (spec.chart !== undefined && !dashboardCharts(group).includes(spec.chart)) return 'chart';
    return interactionIssue(table, spec);
}

/** @param {unknown} label @param {string} fallback @param {number} [max] */
const title = (label, fallback, max = 80) => (typeof label === 'string' && label.trim() ? label.trim() : fallback).slice(0, max);

/** @param {Column} field */
const fieldName = (field) => title(field.name, field.key, 120);

/** @param {string} fn @param {Dashboard} spec */
function aggregate(fn, spec) {
    return { fn, ...(fn === 'count' ? {} : { field: spec.value }), as: 'result' };
}

/** @param {Dashboard} spec */
function numberFormat(spec) {
    return spec.currency ? { formatOptions: { currency: spec.currency, decimals: 2 } } : {};
}

/**
 * @param {Table} table
 * @param {Dashboard} spec
 * @param {string} fn
 * @param {string} label
 * @param {string} icon
 * @returns {Part}
 */
function tile(table, spec, fn, label, icon) {
    const lead = spec.value ? fn === 'sum' : fn === 'count';
    return {
        type: 'stat', tempId: fn, style: { span: spec.value ? 4 : 12 },
        props: {
            label, icon, look: lead ? 'gradient' : 'tile',
            value: {
                kind: 'aggregate', tableId: table.id, aggregates: [aggregate(fn, spec)],
                pick: { row: 'first', column: 'result' },
            },
            ...(fn === 'count' ? {} : numberFormat(spec)),
        },
    };
}

/** @param {Table} table @param {Dashboard} spec @param {Column} group */
function chartRead(table, spec, group) {
    const byMonth = DATES.has(group.type);
    return {
        kind: 'aggregate', tableId: table.id,
        groupBy: [{ field: group.key, as: 'category', ...(byMonth && { bucket: 'month' }), ...(group.labelKey && { relatedField: group.labelKey }) }],
        aggregates: [aggregate(spec.value ? 'sum' : 'count', spec)],
        sort: { field: byMonth ? 'category' : 'result', dir: 'desc' },
        limit: byMonth ? 120 : 10,
    };
}

/** @param {Dashboard} spec @param {Column} group @param {string} label
 * @param {{source: object, xKey: string, yKey: string}} read @returns {Part}
 */
function chart(spec, group, label, { source, xKey, yKey }) {
    const byMonth = DATES.has(group.type);
    const plot = spec.chart ?? dashboardCharts(group)[0];
    const heading = title(spec.labels?.chart, byMonth ? fieldName(group) : fieldName(group) + ' · Top 10', 120);
    return {
        type: 'chart', tempId: 'breakdown', style: { span: spec.layout === 'stacked' ? 12 : 5, height: 'lg' },
        props: {
            ...dashboardFrame(spec.framing), title: heading, source, xKey, series: [{ key: yKey, label }],
            chartType: byMonth ? plot : 'bar', ...(byMonth && { xType: 'time' }),
            ...(plot === 'bars' && { orientation: 'horizontal' }),
            showLegend: false, ...(spec.measures && { valueFormat: 'auto' }),
            ...(spec.currency && { valueFormat: 'currency', ...numberFormat(spec) }),
        },
    };
}

/** @type {Record<string, string>} */
const COLUMN_FORMATS = {
    number: 'number', autonumber: 'number', date: 'date', datetime: 'datetime', bool: 'boolean',
    relation: 'relation', select: 'badge', multiselect: 'tags', user: 'user',
};

/** @param {Table} table @param {Dashboard} spec @returns {Part} */
function records(table, spec) {
    const fields = new Map(table.fields.map((f) => [f.key, f]));
    const columns = (spec.columns || []).map((key) => {
        const field = fields.get(key) ?? { key, type: 'text' };
        const money = key === spec.value && spec.currency;
        const display = money ? { format: 'currency', ...numberFormat(spec) } : { format: COLUMN_FORMATS[field.type] ?? 'text' };
        return { key, label: fieldName(field), ...display, sortable: true, truncate: true };
    });
    return {
        type: 'data_grid', tempId: 'records', style: { span: spec.groupBy && spec.layout !== 'stacked' ? 7 : 12 },
        props: {
            ...dashboardFrame(spec.framing), columns, source: { kind: 'records', tableId: table.id, fields: columns.map((c) => c.key), limit: 50,
                ...displayExpansions(table.fields, spec.columns || []) },
            pagination: 'loadMore', pageSize: 10, density: 'compact', searchable: true, look: 'striped',
            emptyText: title(spec.labels?.empty, 'No records to show.', 200),
        },
    };
}

/**
 * Pass only a spec accepted by dashboardIssue. No supplied binding, formula, URL, event or
 * arbitrary component property is copied. Aggregates describe the whole table, independent
 * of the text the viewer types into the separate records grid.
 * @param {Table} table @param {Dashboard} spec @param {string} name @param {string} [screenId] @returns {Part[]}
 */
export function dashboardParts(table, spec, name, screenId = table.id) {
    const value = table.fields.find((f) => f.key === spec.value);
    const group = table.fields.find((f) => f.key === spec.groupBy);
    const count = title(spec.labels?.count, 'Records');
    const total = title(spec.labels?.total, value ? 'Total ' + fieldName(value) : count);
    const average = title(spec.labels?.average, value ? 'Average ' + fieldName(value) : '');
    const heading = title(name, table.name || table.id, 120);
    /** @type {Part[]} */
    const parts = [{
        type: 'page_header', tempId: 'heading', style: { span: 12 },
        props: { title: heading, look: spec.heading ?? 'split', showDivider: true, icon: 'ChartNoAxesCombined' },
    }];
    if (spec.measures) return withInteractions([...parts, ...reportParts(table, spec, group)], table, spec, screenId);
    if (value) parts.push(tile(table, spec, 'sum', total, 'Sigma'));
    parts.push(tile(table, spec, 'count', count, 'Rows3'));
    if (value) parts.push(tile(table, spec, 'avg', average, 'ChartNoAxesColumn'));
    if (group) parts.push(chart(spec, group, value ? total : count, { source: chartRead(table, spec, group), xKey: 'category', yKey: 'result' }));
    parts.push(records(table, spec));
    return withInteractions(parts, table, spec, screenId);
}

/** @param {Metric} m */
const metricLabel = (m) => title(m.name, m.key);

/** @param {Metric[]} metrics @param {Column} group */
function reportRead(metrics, group) {
    const measures = metrics.map((m) => m.key);
    // Keep the dimension distinct even if a measure has the same name as a field.
    let as = 'category';
    while (measures.includes(as)) as += '_group';
    const byMonth = DATES.has(group.type);
    const source = {
        kind: 'measures', measures,
        by: [byMonth ? { date: group.key, level: 'month', as } : { field: group.key, as }],
        sort: [{ by: byMonth ? as : measures[0], dir: 'desc' }], limit: byMonth ? 120 : 10,
    };
    return { source, xKey: as, yKey: measures[0] };
}

/**
 * Use the report runtime's own queries for all visuals. Selecting a chart bar can filter the
 * other visuals. The grid holds the same grouped numbers, never the source table's records.
 * @param {Table} table @param {Dashboard} spec @param {Column | undefined} group @returns {Part[]}
 */
function reportParts(table, spec, group) {
    const metrics = selectedMetrics(table, spec);
    /** @type {Part[]} */
    const tiles = metrics.map((metric, i) => ({
        type: 'stat', tempId: 'metric_' + (i + 1), style: { span: 12 / metrics.length },
        props: {
            label: metricLabel(metric), icon: i ? 'ChartNoAxesColumn' : 'Sigma', look: i ? 'tile' : 'gradient',
            value: { kind: 'measures', measures: [metric.key] },
        },
    }));
    if (!group || !metrics.length) return tiles;
    const read = reportRead(metrics, group);
    const columns = [
        { key: read.xKey, label: fieldName(group), format: 'text', sortable: true },
        ...metrics.map((metric) => ({ key: metric.key, label: metricLabel(metric), sortable: true })),
    ];
    return [...tiles, chart(spec, group, metricLabel(metrics[0]), read), {
        type: 'data_grid', tempId: 'summary', style: { span: spec.layout === 'stacked' ? 12 : 7 },
        props: {
            // The runtime identifies a visual by binding identity. Only the chart ignores its own filter.
            ...dashboardFrame(spec.framing), columns, source: { ...read.source }, look: 'striped', density: 'compact', pageSize: 10,
            emptyText: title(spec.labels?.empty, 'No records to show.', 200),
        },
    }];
}
