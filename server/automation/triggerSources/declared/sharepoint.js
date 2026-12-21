// @typecheck strict
/** User-scoped delta polling. It works without a public webhook endpoint. */
const { OUTPUT_SCHEMAS_SHAREPOINT } = require('../../outputSchemasSharePoint.mts');
const sample = OUTPUT_SCHEMAS_SHAREPOINT.sharepoint_get_item.sample;

module.exports = { TRIGGER_SOURCES: [{
    id: 'sharepoint',
    label: 'SharePoint',
    order: 105,
    defaultEvent: 'list.item.changed',
    availability: { kind: 'tools', apps: ['sharepoint'] },
    events: [{
        id: 'list.item.changed',
        label: 'List item created or modified',
        fields: Object.keys(sample),
        sample,
        configFields: [
            { key: 'siteId', label: 'Site ID', hint: 'Use the Graph ID from the SharePoint Get site action.' },
            { key: 'listId', label: 'List ID', hint: 'Use the ID from the SharePoint List lists action.' },
        ],
        scope: 'user',
        source: { kind: 'poller' },
    }],
}] };
