import { DASHBOARD_FILTERS } from '../../shared/appDefinition/dashboardInteractions.mjs';
import { DASHBOARD_CHARTS, DASHBOARD_COLUMNS, DASHBOARD_FRAMES, DASHBOARD_HEADINGS, DASHBOARD_LAYOUTS, DASHBOARD_MEASURES } from '../../shared/appDefinition/dashboard.mjs';

export const DASHBOARD_GUIDE = 'For one existing table, app_add_screen {name,dashboard:{tableId,columns,value,groupBy,currency,filters,labels}} adds live totals, chart and grid. Or use {tableId,measures,groupBy,filters,drillBy} for a report. Use real keys, localise labels and refine by id. For custom layouts compose directly.';

/** The optional layout in app_add_screen. Display strings are plain component labels. */
export const dashboard = {
    type: 'object',
    description: 'One editable screen over an existing table. Either columns for a searchable grid with count, sum and average of value, or measures for a report. Optional groupBy chart, monthly for dates, top 10 otherwise.',
    properties: {
        tableId: { type: 'string' },
        columns: { type: 'array', minItems: 1, maxItems: DASHBOARD_COLUMNS, items: { type: 'string' } },
        measures: { type: 'array', minItems: 1, maxItems: DASHBOARD_MEASURES, items: { type: 'string' },
            description: 'Saved base measure keys on this table without parameters. Omit columns, value and currency. With groupBy the first measure drives a chart and the grid shows grouped measures.' },
        value: { type: 'string', description: 'Number field.' },
        groupBy: { type: 'string' },
        currency: { type: 'string' },
        filters: { type: 'array', maxItems: DASHBOARD_FILTERS, items: { type: 'string' },
            description: 'Screen-wide filters by stored text, select, boolean, date or datetime field keys. Dates include both days.' },
        relativePeriod: { type: 'boolean', description: 'With measures, use preset periods for date filters.' },
        drillBy: { type: 'string', description: 'With measures, drill from groupBy to another category or date field. Repeat a monthly date field for day detail if the measures support it.' },
        framing: { type: 'string', enum: [...DASHBOARD_FRAMES], description: 'Panels around the chart and grid by default. Choose plain to let the page show through.' },
        heading: { type: 'string', enum: [...DASHBOARD_HEADINGS] },
        layout: { type: 'string', enum: [...DASHBOARD_LAYOUTS], description: 'Chart beside the grid or above it.' },
        chart: { type: 'string', enum: [...DASHBOARD_CHARTS], description: 'With groupBy only. Dates use area or line. Categories use bars or columns.' },
        labels: { type: 'object', properties: { count: { type: 'string' }, total: { type: 'string' }, average: { type: 'string' }, chart: { type: 'string' }, empty: { type: 'string' } } },
    },
    required: ['tableId'],
};
