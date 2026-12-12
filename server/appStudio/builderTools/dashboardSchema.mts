import { DASHBOARD_COLUMNS } from '../../shared/appDefinition/dashboard.mjs';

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
        labels: { type: 'object', properties: { count: { type: 'string' }, total: { type: 'string' }, average: { type: 'string' }, chart: { type: 'string' }, empty: { type: 'string' } } },
    },
    required: ['tableId', 'columns'],
};
