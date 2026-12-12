// @typecheck strict
/**
 * A starting screen over one table, used by the editor and app_add_screen. Only descriptors
 * cross the boundary. The runtime reads the rows and grouped totals as the signed-in viewer.
 * Every component remains editable, and changing the recipe never alters a saved screen.
 *
 * @typedef {{key: string, type: string, name?: string, computed?: unknown}} Column
 * @typedef {{id: string, name?: string, fields: Column[], layer?: string}} Table
 * @typedef {{count?: string, total?: string, average?: string, chart?: string, empty?: string}} Labels
 * @typedef {'bars'|'columns'|'area'|'line'} Chart
 * @typedef {'split'|'stacked'} Layout
 * @typedef {'split'|'banner'|'spotlight'} Heading
 * @typedef {{value?: string, groupBy?: string, columns: string[], currency?: string, labels?: Labels, chart?: Chart, layout?: Layout, heading?: Heading}} Dashboard
 * @typedef {{type: string, tempId: string, props: Record<string, unknown>, style: {span: number, height?: string}}} Part
 */

export const DASHBOARD_COLUMNS = 12;
/** @type {readonly Layout[]} */
export const DASHBOARD_LAYOUTS = ['split', 'stacked'];
/** @type {readonly Heading[]} */
export const DASHBOARD_HEADINGS = ['split', 'banner', 'spotlight'];
/** @type {readonly Chart[]} */
export const DASHBOARD_CHARTS = ['bars', 'columns', 'area', 'line'];
const DIMENSIONS = new Set(['text', 'select', 'date', 'datetime', 'bool']);
const DATES = new Set(['date', 'datetime']);

/** @param {Column | undefined} field @returns {Chart[]} */
export function dashboardCharts(field) {
    if (!field || !canGroup(field)) return [];
    return DATES.has(field.type) ? ['area', 'line'] : ['bars', 'columns'];
}

/** @param {Column} field */
export const canGroup = (field) => !field.computed && DIMENSIONS.has(field.type);

/** @param {Column} field */
export const canSum = (field) => !field.computed && field.type === 'number';

/** @param {Column} field */
export const canDisplay = (field) => !['file', 'json', 'richtext'].includes(field.type ?? '');

/** @param {Table} table @param {unknown} columns */
function validColumns(table, columns) {
    if (!Array.isArray(columns) || !columns.length || columns.length > DASHBOARD_COLUMNS) return false;
    const fields = new Set(table.fields.filter(canDisplay).map((f) => f.key));
    return new Set(columns).size === columns.length && columns.every((k) => fields.has(k));
}

/** @param {Table} table @param {Dashboard} spec */
export function dashboardIssue(table, spec) {
    if (!table?.id || table.layer === 'raw' || !Array.isArray(table.fields)) return 'tableId';
    if (!validColumns(table, spec?.columns)) return 'columns';
    if (spec.value && !table.fields.some((f) => f.key === spec.value && canSum(f))) return 'value';
    if (spec.groupBy && !table.fields.some((f) => f.key === spec.groupBy && canGroup(f))) return 'groupBy';
    if (spec.currency && (!spec.value || typeof spec.currency !== 'string' || !/^[A-Z]{3}$/.test(spec.currency))) return 'currency';
    return presentationIssue(table, spec);
}

/** @param {Table} table @param {Dashboard} spec */
function presentationIssue(table, spec) {
    if (spec.heading !== undefined && !DASHBOARD_HEADINGS.includes(spec.heading)) return 'heading';
    if (spec.layout !== undefined && !DASHBOARD_LAYOUTS.includes(spec.layout)) return 'layout';
    const group = table.fields.find((f) => f.key === spec.groupBy);
    if (spec.chart !== undefined && !dashboardCharts(group).includes(spec.chart)) return 'chart';
    return null;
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

/** @param {Table} table @param {Dashboard} spec @param {Column} group @param {string} label @returns {Part} */
function chart(table, spec, group, label) {
    const byMonth = DATES.has(group.type);
    const plot = spec.chart ?? dashboardCharts(group)[0];
    const heading = title(spec.labels?.chart, byMonth ? fieldName(group) : fieldName(group) + ' · Top 10', 120);
    const source = {
        kind: 'aggregate', tableId: table.id,
        groupBy: [{ field: group.key, as: 'category', ...(byMonth ? { bucket: 'month' } : {}) }],
        aggregates: [aggregate(spec.value ? 'sum' : 'count', spec)],
        sort: { field: byMonth ? 'category' : 'result', dir: 'desc' },
        limit: byMonth ? 120 : 10,
    };
    return {
        type: 'chart', tempId: 'breakdown', style: { span: spec.layout === 'stacked' ? 12 : 5, height: 'lg' },
        props: {
            title: heading, source, xKey: 'category', series: [{ key: 'result', label }],
            chartType: byMonth ? plot : 'bar', ...(byMonth && { xType: 'time' }),
            ...(plot === 'bars' && { orientation: 'horizontal' }),
            showLegend: false, ...(spec.currency && { valueFormat: 'currency', ...numberFormat(spec) }),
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
    const columns = spec.columns.map((key) => {
        const field = fields.get(key) ?? { key, type: 'text' };
        const money = key === spec.value && spec.currency;
        const display = money ? { format: 'currency', ...numberFormat(spec) } : { format: COLUMN_FORMATS[field.type] ?? 'text' };
        return { key, label: fieldName(field), ...display, sortable: true, truncate: true };
    });
    return {
        type: 'data_grid', tempId: 'records', style: { span: spec.groupBy && spec.layout !== 'stacked' ? 7 : 12 },
        props: {
            columns, source: { kind: 'records', tableId: table.id, fields: [...spec.columns], limit: 50 },
            pagination: 'loadMore', pageSize: 10, density: 'compact', searchable: true, look: 'striped',
            emptyText: title(spec.labels?.empty, 'No records to show.', 200),
        },
    };
}

/**
 * Pass only a spec accepted by dashboardIssue. No supplied binding, formula, URL, event or
 * arbitrary component property is copied. Aggregates describe the whole table, independent
 * of the text the viewer types into the separate records grid.
 * @param {Table} table @param {Dashboard} spec @param {string} name @returns {Part[]}
 */
export function dashboardParts(table, spec, name) {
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
    if (value) parts.push(tile(table, spec, 'sum', total, 'Sigma'));
    parts.push(tile(table, spec, 'count', count, 'Rows3'));
    if (value) parts.push(tile(table, spec, 'avg', average, 'ChartNoAxesColumn'));
    if (group) parts.push(chart(table, spec, group, value ? total : count));
    parts.push(records(table, spec));
    return parts;
}
