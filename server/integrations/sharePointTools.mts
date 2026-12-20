import { createRequire } from 'node:module';
import { sharePointSession } from '../core/integrations/sharePointScope.mts';
import {
    continuation, graphCall, idOf, itemId, itemOf, listPath, listRef, rowsOf, siteByUrl,
    type GraphReader, type ListRef,
} from '../core/integrations/sharePointLists.mts';
import { changesList, isSharePointTool } from './sharePointDefinitions.mts';

const nodeRequire = createRequire(import.meta.url);
type Row = Record<string, unknown>;
type Client = (path: string, options?: RequestInit) => Promise<Row>;
type Context = { userId?: string | null; session?: unknown; askerUserId?: string | null; lentConnection?: unknown };
interface Dependencies {
    resolveMicrosoftSession: Parameters<typeof sharePointSession>[0];
    graphFetch: GraphReader;
}

function dependencies(): Dependencies {
    return {
        resolveMicrosoftSession: nodeRequire('../auth/microsoftSessionHydration.js').resolveMicrosoftSession,
        graphFetch: nodeRequire('./msGraphClient.js').graphFetch,
    };
}

function validField(key: string, value: unknown): boolean {
    if (!key || key.length > 255 || key.includes('@') || ['__proto__', 'constructor', 'prototype'].includes(key)) return false;
    return value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
}

function fieldsOf(raw: unknown) {
    const invalid = new Error('Provide the SharePoint columns as a JSON object of internal column names and simple values.');
    let fields = raw;
    if (typeof fields === 'string') {
        try { fields = JSON.parse(fields); } catch { throw invalid; }
    }
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw invalid;
    const entries = Object.entries(fields);
    if (!entries.length || entries.length > 200) throw invalid;
    if (!entries.every(([key, value]) => validField(key, value))) throw invalid;
    if (Buffer.byteLength(JSON.stringify(fields)) > 131_072) throw new Error('The SharePoint fields exceed 128 KiB.');
    return Object.fromEntries(entries);
}

function versionHeader(value: unknown, required: boolean): Record<string, string> {
    if (!required && (value == null || value === '')) return {};
    if (typeof value !== 'string' || value.length > 512 || !value.trim() || value.includes('*') || value.includes('\r') || value.includes('\n')) {
        throw new Error('Use the exact eTag from the SharePoint item.');
    }
    return { 'If-Match': value };
}

/** Read the whole collection or fail. Never describe a prefix as a complete list. */
async function collect(call: Client, path: string, query: string) {
    const rows: Row[] = [];
    const seen = new Set<string>();
    let next = path + query;
    let size = 0;
    while (true) {
        if (seen.has(next) || seen.size >= 20) throw new Error('SharePoint pagination did not end within 20 pages.');
        seen.add(next);
        const page = await call(next);
        const items = rowsOf(page);
        size += Buffer.byteLength(JSON.stringify(items));
        if (size > 1_048_576 || rows.length + items.length > 1000) throw new Error('The SharePoint list exceeds 1,000 items or 1 MiB.');
        rows.push(...items);
        if (!page['@odata.nextLink']) return rows;
        next = continuation(page['@odata.nextLink'], path);
    }
}

function named(row: Row, key: 'siteId' | 'listId') {
    return { [key]: idOf(row.id, key), displayName: String(row.displayName ?? ''), webUrl: String(row.webUrl ?? '') };
}

async function writeItem(name: string, args: Row, ref: ListRef, call: Client) {
    const list = listPath(ref);
    if (name === 'sharepoint_create_item') {
        const fields = fieldsOf(args.fields);
        const created = await call(list, { method: 'POST', body: JSON.stringify({ fields }) });
        return itemOf({ fields, ...created }, ref);
    }
    const id = itemId(args.itemId);
    const path = list + '/' + id;
    const remove = name === 'sharepoint_delete_item';
    const headers = versionHeader(args.eTag, remove);
    if (remove) {
        await call(path, { method: 'DELETE', headers });
        return { ...ref, itemId: id, deleted: true };
    }
    if (name !== 'sharepoint_update_item') throw new Error('Unknown SharePoint action.');
    const fields = fieldsOf(args.fields);
    const updated = await call(path + '/fields', { method: 'PATCH', headers, body: JSON.stringify(fields) });
    return { ...ref, itemId: id, fields: Object.fromEntries(Object.entries(updated).filter(([k]) => !k.startsWith('@odata.'))) };
}

export async function executeSharePointTool(name: string, args: Row, ctx: Context, deps = dependencies()) {
    if (!isSharePointTool(name)) throw new Error('Unknown SharePoint action.');
    // A Microsoft connection might be lent for a mailbox. It never grants
    // the borrower's automations the owner's SharePoint site access.
    if (!ctx.userId || ctx.lentConnection || (ctx.askerUserId && ctx.askerUserId !== ctx.userId)) {
        throw new Error('Use your own Microsoft connection for SharePoint lists.');
    }
    const connection = await sharePointSession(deps.resolveMicrosoftSession, ctx.session, ctx.userId, changesList(name));
    if (!connection) throw new Error('Connect SharePoint with the required permissions under Settings → Connections → Microsoft 365.');
    const call: Client = (path, options) => graphCall(deps.graphFetch, connection.session, path, options);
    if (name === 'sharepoint_get_site') return named(await call(siteByUrl(args.siteUrl)), 'siteId');
    if (name === 'sharepoint_list_lists') {
        const siteId = idOf(args.siteId, 'siteId');
        const lists = await collect(call, '/sites/' + siteId + '/lists', '?$select=id,displayName,webUrl');
        return { siteId, lists: lists.map(row => named(row, 'listId')), count: lists.length };
    }
    const ref = listRef(args);
    const path = listPath(ref);
    if (name === 'sharepoint_list_items') {
        const rows = await collect(call, path, '?$expand=fields&$top=100');
        return { ...ref, items: rows.map(row => itemOf(row, ref)), count: rows.length };
    }
    if (name === 'sharepoint_get_item') return itemOf(await call(path + '/' + itemId(args.itemId) + '?$expand=fields'), ref);
    return writeItem(name, args, ref, call);
}
