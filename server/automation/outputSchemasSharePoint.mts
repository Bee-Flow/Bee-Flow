const site = { siteId: 'contoso.sharepoint.com,site-id,web-id', displayName: 'Projects', webUrl: 'https://contoso.sharepoint.com/sites/Projects' };
const list = { listId: 'list-id', displayName: 'Requests', webUrl: site.webUrl + '/Lists/Requests' };
const fields = { Title: 'Request 42', Status: 'New' };
const row = { siteId: site.siteId, listId: list.listId, itemId: '42' };
const sample = {
    ...row, fields, eTag: '"item,1"', webUrl: list.webUrl + '/DispForm.aspx?ID=42',
    createdDateTime: '2026-02-01T10:00:00Z', lastModifiedDateTime: '2026-02-01T10:00:00Z',
};
const keys = { siteId: 'string', listId: 'string', itemId: 'string' };
const echo = { siteId: 'siteId', listId: 'listId', itemId: 'itemId' };
const item = {
    shape: { ...keys, fields: 'object', eTag: 'string', webUrl: 'string', createdDateTime: 'string', lastModifiedDateTime: 'string' },
    sample,
};

/** The write samples keep dry runs useful without making a Graph write. */
export const OUTPUT_SCHEMAS_SHAREPOINT = {
    sharepoint_get_site: { shape: { siteId: 'string', displayName: 'string', webUrl: 'string' }, sample: site },
    sharepoint_list_lists: {
        shape: { siteId: 'string', lists: 'array of { listId, displayName, webUrl }', count: 'number' },
        sample: { siteId: site.siteId, lists: [list], count: 1 },
    },
    sharepoint_list_items: {
        shape: { siteId: 'string', listId: 'string', items: 'array of { siteId, listId, itemId, fields, eTag, webUrl, createdDateTime, lastModifiedDateTime }', count: 'number' },
        sample: { siteId: site.siteId, listId: list.listId, items: [sample], count: 1 },
    },
    sharepoint_get_item: item,
    sharepoint_create_item: { ...item, echo: { siteId: 'siteId', listId: 'listId', fields: 'fields' } },
    sharepoint_update_item: {
        shape: { ...keys, fields: 'object' }, sample: { ...row, fields: { Status: 'Approved' } }, echo: { ...echo, fields: 'fields' },
    },
    sharepoint_delete_item: { shape: { ...keys, deleted: 'boolean' }, sample: { ...row, deleted: true }, echo },
};
