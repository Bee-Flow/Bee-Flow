type Property = { type: 'string' | 'object'; description: string };
const siteId: Property = { type: 'string', description: 'Graph site ID from Get site (host,site GUID,web GUID).' };
const listId: Property = { type: 'string', description: 'List ID from List lists. Use the ID, not the display name.' };
const itemId: Property = { type: 'string', description: 'Numeric ID of the list item.' };
const fields: Property = { type: 'object', description: 'Internal column names and their values, e.g. {"Status":"Approved"}. Use text, numbers, booleans or null.' };
const eTag: Property = { type: 'string', description: 'The exact eTag from the item. The action fails if someone changed it since you read it.' };

function action(name: string, description: string, properties: Record<string, Property>, optional: string[] = []) {
    return {
        type: 'function',
        function: {
            name: 'sharepoint_' + name,
            description,
            parameters: { type: 'object', properties, required: Object.keys(properties).filter(key => !optional.includes(key)), additionalProperties: false },
        },
    };
}

export const SHAREPOINT_READ = [
    action('get_site', 'Find a SharePoint site by its URL and return the site ID.', {
        siteUrl: { type: 'string', description: 'The site URL, e.g. https://contoso.sharepoint.com/sites/Projects.' },
    }),
    action('list_lists', 'List the visible lists on a SharePoint site and their IDs.', { siteId }),
    action('list_items', 'Read a SharePoint list with its columns, up to 1,000 items.', { siteId, listId }),
    action('get_item', 'Read one SharePoint list item, its columns and its version (eTag).', { siteId, listId, itemId }),
];
export const SHAREPOINT_WRITE = [
    action('create_item', 'Create one SharePoint list item with the supplied column values.', { siteId, listId, fields }),
    action('update_item', 'Change only the specified columns of a SharePoint item. Supply its eTag to prevent overwriting a newer edit.', { siteId, listId, itemId, fields, eTag }, ['eTag']),
    action('delete_item', 'Delete one SharePoint list item if its version still matches the supplied eTag.', { siteId, listId, itemId, eTag }),
];
export const SHAREPOINT_TOOLS = [...SHAREPOINT_READ, ...SHAREPOINT_WRITE];
const names = new Set(SHAREPOINT_TOOLS.map(t => t.function.name));
export function isSharePointTool(name: string) { return names.has(name); }
export function changesList(name: string) { return SHAREPOINT_WRITE.some(t => t.function.name === name); }
