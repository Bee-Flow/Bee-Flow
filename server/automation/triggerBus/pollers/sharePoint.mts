/**
 * List item delta returns the last state per item, including tombstones.
 * The first tick requests token=latest. Subsequent reads stage one complete
 * batch with its cursor via pollBatch, so a failed read never advances it.
 * No user data, field values or bearer credentials belong in the cursor.
 */
import { sharePointSession } from '../../../core/integrations/sharePointScope.mts';
import {
    continuation, graphCall, itemId, itemOf, listPath, listRef, rowsOf,
    type GraphReader, type ListRef,
} from '../../../core/integrations/sharePointLists.mts';

type Sub = { id: string; userId: string; lastCursor?: string | null; filter?: Record<string, unknown> | null };
type Context = {
    store: () => { updateSubscription: (id: string, patch: { lastCursor: string }) => Promise<unknown> };
    microsoftSession: Parameters<typeof sharePointSession>[0];
    msGraphClient: () => { graphFetch: GraphReader };
};
type Cursor = ListRef & { link: string; anchor: boolean };
type Row = Record<string, unknown>;

function cursorFor(raw: string | null | undefined, ref: ListRef): Cursor | null {
    if (!raw) return null;
    try {
        const cursor: Cursor = JSON.parse(raw);
        if (typeof cursor.siteId !== 'string' || typeof cursor.listId !== 'string'
            || typeof cursor.link !== 'string' || typeof cursor.anchor !== 'boolean') throw new Error('shape');
        if (cursor.siteId !== ref.siteId || cursor.listId !== ref.listId) return null;
        return cursor;
    } catch { throw new Error('Invalid SharePoint trigger position. Reconfigure the list to resume.'); }
}

function rememberLatest(latest: Map<string, Row>, page: Row) {
    for (const row of rowsOf(page)) {
        const id = itemId(row.id);
        if (row.deleted || row['@removed']) latest.delete(id);
        else latest.set(id, row);
    }
}

async function changes(ref: ListRef, cursor: Cursor | null, read: (path: string) => Promise<Row>) {
    const endpoint = listPath(ref) + '/delta';
    const anchor = cursor?.anchor ?? true;
    let path = cursor ? continuation(cursor.link, endpoint) : endpoint + '?token=latest&$expand=fields&$top=100';
    const seen = new Set<string>();
    const latest = new Map<string, Row>();
    let bytes = 0;
    // Continue a long collection on the next tick from its validated link.
    while (true) {
        seen.add(path);
        const page = await read(path);
        bytes += Buffer.byteLength(JSON.stringify(page));
        if (bytes > 2_097_152) throw new Error('SharePoint changes exceed 2 MiB in one poll.');
        if (!anchor) rememberLatest(latest, page);
        const next = page['@odata.nextLink'];
        const link = next ?? page['@odata.deltaLink'];
        const nextPath = continuation(link, endpoint);
        if (seen.has(nextPath) && (next || latest.size)) throw new Error('Microsoft Graph repeated a SharePoint change link.');
        if (!next || seen.size >= 5 || latest.size >= 500) {
            const lastCursor = JSON.stringify({ ...ref, link, anchor: anchor && !!next });
            return { lastCursor, events: Array.from(latest.values(), row => itemOf(row, ref)) };
        }
        path = nextPath;
    }
}

export function createSharePointPollers(ctx: Context) {
    return {
        'list.item.changed': async (sub: Sub, session: unknown) => {
            const ref = listRef(sub.filter ?? {});
            const cursor = cursorFor(sub.lastCursor, ref);
            const connection = await sharePointSession(ctx.microsoftSession, session, sub.userId);
            if (!connection) throw new Error('Allow SharePoint list reading in Settings → Connections → Microsoft 365.');
            const { graphFetch } = ctx.msGraphClient();
            const batch = await changes(ref, cursor, path => graphCall(graphFetch, connection.session, path));
            if (batch.lastCursor !== sub.lastCursor) {
                await ctx.store().updateSubscription(sub.id, { lastCursor: batch.lastCursor });
            }
            return batch.events;
        },
    };
}
