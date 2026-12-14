// @typecheck strict
'use strict';

/**
 * One optional starting layout in app_add_screen. An ordinary screen and an ordinary batch
 * of components go through their existing checks together. A rejection leaves the screen,
 * the default Home and the bookkeeping for the following component calls untouched.
 */
const { dashboardIssue, dashboardParts, dashboardMetrics, dashboardFields } = require('../../../shared/appDefinition/dashboard.mjs');
const { ownerOnlyTable } = require('../../layerReadRole.mts');
const { applyAddScreen } = require('./screens');
const { applyAddComponents } = require('./addComponents');

const FIX = {
    tableId: 'Use an existing app or model table ID, never a source or a raw table.',
    columns: 'Choose 1 to 12 different column keys from the table. Leave out files, rich text and JSON.',
    measures: 'Use 1 to 3 saved base measure keys for this table, without parameters. Omit columns, value and currency.',
    value: 'Pick a stored number field for the sum and average, or omit value for a count.',
    groupBy: 'Group by a text, select, date, datetime or boolean field, or omit groupBy. For records you may also use a single local relation with a display field.',
    currency: 'For a monetary value use its three-letter uppercase currency code, otherwise omit currency.',
    chart: 'Choose area or line with dates, bars or columns with other groups. Omit chart to use the default.',
    filters: 'Use up to 4 distinct text, select, date, datetime or boolean field keys from this table. Omit computed fields.',
    relativePeriod: 'Use true only with measures and a date or datetime field in filters.',
    drillBy: 'For measures with groupBy, choose another category or date field. Repeat a monthly date field to drill to days only when all measures support days.',
    framing: 'Use panels or plain for the chart and grid.',
    heading: 'Use split, banner or spotlight for the heading.',
    layout: 'Use split for a side-by-side layout or stacked for a full-width grid.',
};

/** @typedef {import('../../builderTools').BuilderDraft} BuilderDraft */
/** @typedef {import('../../../shared/appDefinition/dashboard.mjs').Dashboard & {tableId: string}} DashboardInput */

/** @param {BuilderDraft} draftWrap @param {DashboardInput} spec */
function tableFor(draftWrap, spec) {
    const table = draftWrap.dataModel?.tables?.find((item) => item?.id === spec?.tableId);
    if (!table?.fields || ownerOnlyTable(table)) return null;
    const metrics = dashboardMetrics(table, draftWrap.dataModel?.measures);
    const fields = dashboardFields(table.fields, table.source ? [] : draftWrap.dataModel?.tables || []);
    return { id: table.id, fields, name: table.name, metrics };
}

/** @param {BuilderDraft} draftWrap @param {{ name: string, dashboard?: DashboardInput }} args */
function applyScreenWithLayout(draftWrap, args) {
    if (args?.dashboard === undefined) return applyAddScreen(draftWrap, args);
    const spec = args.dashboard;
    const table = tableFor(draftWrap, spec);
    if (!table) return { error: 'Invalid dashboard.tableId. No screen added.', _fixHint: FIX.tableId };
    const issue = dashboardIssue(table, spec);
    if (issue) return { error: `Invalid dashboard.${issue}. No screen added.`, _fixHint: FIX[issue] };

    const local = { ...draftWrap, _addedBatches: new Map(draftWrap._addedBatches) };
    const screen = applyAddScreen(local, { icon: 'ChartNoAxesCombined', maxWidth: 'wide', ...args });
    if (screen.error) return screen;
    const components = dashboardParts(table, spec, args.name, screen.screenId);
    const batch = applyAddComponents(local, { parentId: screen.sectionId, components });
    if (batch.error || batch.failed?.length || batch.added?.length !== components.length) {
        return { error: 'Could not build this dashboard. No screen added.', _fixHint: batch.error || 'Build a custom screen using smaller groups of components.' };
    }
    draftWrap.def = local.def;
    draftWrap._lastTouchedScreenId = local._lastTouchedScreenId;
    draftWrap._lastAddedScreenId = local._lastAddedScreenId;
    draftWrap._addedBatches = local._addedBatches;
    return {
        ...screen, ids: batch.ids, added: batch.added,
        _hints: [...(screen._hints || []), ...(batch._hints || []), 'These components are already bound. Use their ids to customise the screen.'],
    };
}

module.exports = { applyScreenWithLayout };
