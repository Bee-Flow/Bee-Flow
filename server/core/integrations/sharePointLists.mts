/** SharePoint lists are always addressed through Graph. A user-supplied ID
 * identifies one segment. A continuation must refer to the same collection
 * before Graph can receive a bearer token. */
type Row = Record<string, unknown>;
export type ListRef = { siteId: string; listId: string };
export type GraphReader = (path: string, session: unknown, options: RequestInit) => Promise<Row>;

export function validId(text: unknown, label: string): text is string {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789-_.';
    const allowed = label === 'siteId' ? chars + ',' : chars;
    return typeof text === 'string' && !!text && text.length <= 512 && text !== '.' && text !== '..'
        && [...text.toLowerCase()].every(c => allowed.includes(c));
}

export function idOf(value: unknown, label: string): string {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!validId(text, label)) throw new Error('Enter a valid SharePoint ' + label + '.');
    return text;
}

export function listRef(args: Row): ListRef {
    return { siteId: idOf(args.siteId, 'siteId'), listId: idOf(args.listId, 'listId') };
}

export function listPath(ref: ListRef): string {
    return '/sites/' + ref.siteId + '/lists/' + ref.listId + '/items';
}

export function itemId(value: unknown): string {
    const raw = typeof value === 'number' ? String(value) : value;
    const id = idOf(raw, 'itemId');
    if (![...id].every(c => c >= '0' && c <= '9')) throw new Error('Enter a numeric SharePoint item ID.');
    return id;
}

export function continuation(raw: unknown, endpoint: string): string {
    const invalid = new Error('Microsoft Graph returned an invalid SharePoint continuation.');
    if (typeof raw !== 'string' || raw.length > 8192) throw invalid;
    try {
        const url = new URL(raw);
        const path = decodeURIComponent(url.pathname).toLowerCase();
        if (url.origin !== 'https://graph.microsoft.com' || url.username || url.password || url.hash
            || path !== '/v1.0' + endpoint.toLowerCase() || !url.search) throw invalid;
        // Keep only the query string from the link. The original, validated
        // endpoint supplies every other part of the next request.
        return endpoint + url.search;
    } catch { throw invalid; }
}

export function siteByUrl(value: unknown): string {
    const invalid = new Error('Enter a SharePoint site URL such as https://contoso.sharepoint.com/sites/Projects.');
    if (typeof value !== 'string' || value.length > 2048) throw invalid;
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' || !url.hostname.endsWith('.sharepoint.com') || url.port
            || url.username || url.password || url.hash || url.search) throw invalid;
        const path = url.pathname.split('/').filter(Boolean).map(part => encodeURIComponent(decodeURIComponent(part))).join('/');
        return '/sites/' + url.hostname + ':/' + path;
    } catch { throw invalid; }
}

export function rowsOf(data: Row): Row[] {
    if (!Array.isArray(data.value) || !data.value.every(isRow)) throw new Error('Microsoft Graph did not return a SharePoint list.');
    return data.value;
}

function isRow(value: unknown): value is Row {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function itemOf(row: Row, ref: ListRef) {
    const fields = isRow(row.fields) ? row.fields : {};
    return {
        ...ref,
        itemId: itemId(row.id),
        eTag: String(row.eTag ?? row['@odata.etag'] ?? ''),
        webUrl: String(row.webUrl ?? ''),
        createdDateTime: String(row.createdDateTime ?? ''),
        lastModifiedDateTime: String(row.lastModifiedDateTime ?? ''),
        fields: Object.fromEntries(Object.entries(fields).filter(([key]) => !key.startsWith('@odata.'))),
    };
}

/** Do not include an upstream message, the continuation URL or submitted
 * column values in the error. A trigger error also reaches server logs. */
export function graphProblem(error: unknown): Error {
    const code = (error as { graphStatus?: unknown })?.graphStatus;
    if (code === 412) return new Error('The SharePoint item has changed. Read it again before updating or deleting it.');
    if (code === 403) return new Error('Microsoft denied SharePoint access. Check site permissions and the connection in Settings.');
    if (code === 410) return new Error('The SharePoint change history expired. Check for missed changes before reactivating the trigger.');
    return new Error('SharePoint request failed' + (typeof code === 'number' ? ' (HTTP ' + code + ').' : '.'));
}

export async function graphCall(fetch: GraphReader, session: unknown, path: string, options: RequestInit = {}) {
    try {
        return await fetch(path, session, { ...options, redirect: 'error' });
    } catch (error) {
        throw graphProblem(error);
    }
}
