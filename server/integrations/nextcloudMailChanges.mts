/** Only the Mail trigger uses the persisted position. Generic searches
 * keep the provider's normal result order and do not inspect this state. */
import { cachedMailPage, messagesOf, type NcFetch } from './nextcloudMailSearch.mts';

type Row = Record<string, unknown>;
type Mailbox = { baseUrl: string, fetch: NcFetch };
type Poll = { mailboxId: number, afterId: number | null, limit: number, rows: unknown[], body: unknown };
type Change = { id: number, data: Row };
const FIRST_PAGE = 20; // Mail SyncService::FIRST_PAGE_SIZE
const CACHE_PAGE = 100; // Mail MessagesController::index limit
const MAX_PAGES = 10;

function positive(value: unknown) {
    const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : null;
}

function message(row: unknown, mailbox: number): Change {
    const data = (row ?? {}) as Row;
    const id = positive(data.databaseId ?? data.id);
    if (!id || (data.mailboxId != null && positive(data.mailboxId) !== mailbox)) {
        throw new Error('Invalid Nextcloud Mail message');
    }
    return { id, data };
}

// The incremental sync selects strictly newer timestamps and can group a
// thread. Read its boundary inclusively from the refreshed singleton cache.
// An empty or removed anchor has no timestamp: a full first page can mean
// there are more rows in the cache, including earlier pages.
function cacheFilter(poll: Poll) {
    if (poll.afterId === null) return null;
    const { changedMessages, vanishedMessages } = poll.body as Row;
    if (Array.isArray(changedMessages)) {
        const anchor = changedMessages.map(item => message(item, poll.mailboxId)).find(m => m.id === poll.afterId);
        const timestamp = positive(anchor?.data.dateInt);
        if (timestamp) return `start:${timestamp}`;
    }
    const removed = Array.isArray(vanishedMessages) && vanishedMessages.some(id => positive(id) === poll.afterId);
    return poll.rows.length >= FIRST_PAGE && (!poll.afterId || removed) ? '' : null;
}

function nextCursor(items: Change[], after: number, filter: string, limit: number) {
    if (items.length < CACHE_PAGE) return null;
    const first = positive(items[0].data.dateInt);
    const last = positive(items[items.length - 1].data.dateInt);
    if (!first || !last || first === last) throw new Error('Nextcloud Mail page boundary is ambiguous');
    if (first < last) {
        // The oldest matching page is already sufficient in this direction.
        if (items.filter(item => item.id > after).length >= limit) return null;
        return last - 1;
    }
    if (!filter && items.some(item => item.id <= after)) return null;
    return last + 1;
}

// Mail uses the user's sort preference and a strict timestamp cursor.
// Overlap one second and deduplicate by database id to include ties.
// A stalled/failed page must never advance the poll past unseen messages.
async function recoverPages(ctx: Mailbox, poll: Poll, changes: Map<number, Row>, filter: string) {
    let cursor: number | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
        const res = await cachedMailPage(ctx, poll.mailboxId, CACHE_PAGE, cursor, filter);
        const rows = res.ok && res.status === 200 ? messagesOf(res.body) : null;
        if (!rows) throw new Error('Nextcloud Mail catch-up unavailable');
        const items = rows.map(row => message(row, poll.mailboxId));
        for (const item of items) changes.set(item.id, item.data);
        const next = nextCursor(items, poll.afterId ?? 0, filter, poll.limit);
        if (next === null) return;
        if (next === cursor) break;
        cursor = next;
    }
    throw new Error('Nextcloud Mail catch-up position could not be confirmed');
}

export async function pollMessagePage(poll: Poll, ctx: Mailbox): Promise<Row[]> {
    const changes = new Map<number, Row>();
    for (const raw of poll.rows) {
        const item = message(raw, poll.mailboxId);
        changes.set(item.id, item.data);
    }
    // On activation, anchor at the highest id in the whole sync response.
    if (poll.afterId === null) {
        if (!changes.size) return [];
        let highest = 0;
        for (const id of changes.keys()) highest = Math.max(id, highest);
        return [changes.get(highest)!];
    }
    const filter = cacheFilter(poll);
    if (filter !== null) await recoverPages(ctx, poll, changes, filter);
    const after = poll.afterId;
    return [...changes.entries()].filter(([id]) => id > after)
        .sort(([a], [b]) => a - b).slice(0, poll.limit).map(([, row]) => row);
}
