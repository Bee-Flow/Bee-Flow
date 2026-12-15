import { createHash } from 'node:crypto';

export const MAX_MESSAGES_PER_TICK = 25;
// A large import can share a single timestamp. Keep the whole boundary
// or fail the observation: dropping its earlier ids would loop forever.
export const MAX_CURSOR_IDS = 5000;
const MAX_PAGES = 32;
const GRAPH = 'https://graph.microsoft.com';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/;

export interface MailCursor { t: string; ids: string[]; m?: string }
type TimeField = 'receivedDateTime' | 'lastModifiedDateTime';
interface Message { id?: unknown; receivedDateTime?: unknown; lastModifiedDateTime?: unknown }
interface Page { value?: Message[]; '@odata.nextLink'?: unknown }
export type GraphFetch = (path: string, session: unknown) => Promise<Page | null | undefined>;
type Read = (path: string) => ReturnType<GraphFetch>;

export function pageSize(cursor: MailCursor) {
    return Math.min(1000, MAX_MESSAGES_PER_TICK + cursor.ids.length);
}

/** Graph sends UTC timestamps with up to seven decimal places. Comparing
 * only milliseconds can strand two different instants on the same page. */
export function instant(t: string) {
    if (!ISO.test(t) || !Number.isFinite(Date.parse(t))) return null;
    return t.slice(0, 19) + t.slice(20, -1).padEnd(7, '0');
}

function message(item: Message, field: TimeField) {
    const t = item?.[field];
    const order = typeof t === 'string' && instant(t);
    if (!order || typeof t !== 'string' || typeof item?.id !== 'string' || !item.id) {
        throw new Error('Incomplete Microsoft Graph mail response');
    }
    const received = typeof item.receivedDateTime === 'string' ? item.receivedDateTime : null;
    return { id: item.id, received, t, order };
}

/** Follow only the continuation of this same Graph mailbox resource. */
function continuation(link: unknown, initial: string) {
    if (typeof link !== 'string') throw new Error('Invalid mail page');
    const url = new URL(link);
    if (url.origin !== GRAPH || url.username || url.password || url.hash ||
        decodeURIComponent(url.pathname) !== decodeURIComponent('/v1.0' + initial.split('?')[0])) {
        throw new Error('Invalid mail continuation');
    }
    return url.pathname.slice('/v1.0'.length) + url.search;
}

async function* pages(fetch: Read, initial: string, field: TimeField) {
    const visited = new Set<string>();
    let path = initial;
    for (;;) {
        if (visited.has(path) || visited.size >= MAX_PAGES) throw new Error('Mail pagination did not converge');
        visited.add(path);
        const data = await fetch(path);
        if (!Array.isArray(data?.value)) throw new Error('Incomplete Microsoft Graph mail page');
        yield data.value.map(item => message(item, field)).sort((a, b) => a.order.localeCompare(b.order));
        if (!data['@odata.nextLink']) return;
        path = continuation(data['@odata.nextLink'], initial);
    }
}

// Long provider identifiers need not fill a cursor. The message dispatched
// and the Graph receipt still use the original id, unchanged.
function marker(id: string) {
    return id.length > 64 ? '#' + createHash('sha256').update(id).digest('base64url') : id;
}

function record(ids: Set<string>, id: string) {
    ids.add(marker(id));
    if (ids.size > MAX_CURSOR_IDS) throw new Error('Too many messages share the same timestamp');
}

/** Do not replay mail already in the inbox at activation, including all
 * other messages received at exactly the newest timestamp. */
export async function activationPosition(fetch: Read, query: string, now: string): Promise<MailCursor> {
    const ids = new Set<string>();
    let t = now;
    let boundary = '';
    for await (const items of pages(fetch, query, 'receivedDateTime')) {
        for (const item of items.reverse()) {
            if (boundary && item.order !== boundary) return { t, ids: [...ids] };
            boundary = item.order;
            t = item.t;
            record(ids, item.id);
        }
    }
    return { t, ids: [...ids] };
}

/** A service may return fewer rows than $top. A page containing only
 * already observed ids is still followed when it has a continuation. */
export async function mailboxPage(fetch: Read, query: string, field: TimeField, cursor: MailCursor) {
    let t = cursor.t;
    let boundary = instant(t);
    if (!boundary || cursor.ids.length > MAX_CURSOR_IDS) throw new Error('Invalid mail position');
    const ids = new Set(cursor.ids.map(marker));
    const messages: Array<{ id: string; received: string | null }> = [];
    for await (const items of pages(fetch, query, field)) {
        for (const item of items) {
            if (item.order < boundary) continue;
            if (item.order > boundary) {
                t = item.t;
                boundary = item.order;
                ids.clear();
            }
            if (ids.has(marker(item.id))) continue;
            record(ids, item.id);
            messages.push({ id: item.id, received: item.received });
            if (messages.length === MAX_MESSAGES_PER_TICK) return { messages, cursor: { t, ids: [...ids] } };
        }
    }
    return { messages, cursor: { t, ids: [...ids] } };
}
