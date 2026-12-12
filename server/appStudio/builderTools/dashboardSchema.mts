import { DASHBOARD_CHARTS, DASHBOARD_COLUMNS, DASHBOARD_HEADINGS, DASHBOARD_LAYOUTS } from '../../shared/appDefinition/dashboard.mjs';

export const DASHBOARD_GUIDE = 'For one existing table, app_add_screen {name,dashboard:{tableId,columns,value,groupBy,currency,labels}} adds live totals, chart and grid. Use field keys, localise labels and refine by id. For saved measures or custom layouts compose directly.';

/** The optional layout in app_add_screen. Display strings are plain component labels. */
export const dashboard = {
    type: 'object',
    description: 'Optional editable starter on one table: heading, count, sum and average of value, breakdown by groupBy (monthly for dates, top 10 otherwise), searchable paged grid. Use real field keys and localise labels. Omit for a custom layout.',
    properties: {
        tableId: { type: 'string' },
        columns: { type: 'array', minItems: 1, maxItems: DASHBOARD_COLUMNS, items: { type: 'string' } },
        value: { type: 'string', description: 'Number field.' },
        groupBy: { type: 'string' },
        currency: { type: 'string' },
        heading: { type: 'string', enum: [...DASHBOARD_HEADINGS] },
        layout: { type: 'string', enum: [...DASHBOARD_LAYOUTS], description: 'Chart beside the grid or above it.' },
        chart: { type: 'string', enum: [...DASHBOARD_CHARTS], description: 'With groupBy only. Dates use area or line. Categories use bars or columns.' },
        labels: { type: 'object', properties: { count: { type: 'string' }, total: { type: 'string' }, average: { type: 'string' }, chart: { type: 'string' }, empty: { type: 'string' } } },
    },
    required: ['tableId', 'columns'],
};
