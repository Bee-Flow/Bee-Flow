/**
 * The request behind `nextcloud_mail_search`.
 *
 * A search WITH a query reads the Mail app's message cache with
 * `GET /api/messages?mailboxId&filter` (MessagesController::index, what the
 * Mail UI's own search box calls), not `POST /api/mailboxes/{id}/sync`. A sync
 * takes a lock on the mailbox, and a second sync of the same mailbox while the
 * first runs fails with MailboxLockedException (409 "already being synced"):
 * an assistant that fired three searches at once got two of them back as 409.
 * The cache read takes no lock, so searches no longer block each other. Both
 * routes parse the query with the same FilterStringParser (from:, to:,
 * subject:, body:, is:, ...); toMailFilter turns the model's query into it.
 *
 * Requests without a query refresh the mailbox from IMAP. Interactive
 * requests need a full sync for more than one page. Automation polls
 * carry their own message id and fetch additional pages at that boundary.
 *
 * Left over (nextcloud/mail lib/Service/Search/MailSearch.php, SyncService):
 *   - the mailbox is locked by a sync that is running (the background job, the
 *     Mail UI, another call): 409. Retried a few times after a short wait.
 *   - the mailbox was never cached (MailboxNotCachedException): initialise
 *     it once. Some versions only populate the cache on an initial sync and
 *     always return an empty newMessages array. Ask for the actual messages
 *     separately in that case.
 */

import { setTimeout as sleep } from 'node:timers/promises';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { api, baseHeaders } = nodeRequire('./nextcloudMailShapes') as {
    api: (baseUrl: string, path: string) => string,
    baseHeaders: Record<string, string>,
};

type NcResponse = { ok: boolean, status: number, headers?: Headers, text: () => Promise<string> };
export type NcFetch = (url: string, options?: Record<string, unknown>) => Promise<NcResponse>;

/** A response whose body was read once and can be read again. */
export type ReadResponse = { fromSync?: boolean, ok: boolean, status: number, headers?: Headers, text: () => Promise<string>, body: unknown };

type Mailbox = { baseUrl: string, fetch: NcFetch };
export type MailSearchArgs = { mailboxId: number | string, query?: string, limit: number, pollAfterId?: number | null };

/** Waits before the 2nd, 3rd and 4th try of a request that met a locked mailbox. */
export const LOCK_RETRY_DELAYS_MS: readonly number[] = [500, 1500, 3000];

const NOT_CACHED = 'MailboxNotCachedException';
/** Nextcloud Mail's SyncService::FIRST_PAGE_SIZE for a regular sync with ids: []. */
const FIRST_PAGE_SIZE = 20;

async function readOnce(res: NcResponse): Promise<ReadResponse> {
    const raw = await res.text().catch(() => '');
    let body: unknown = raw;
    try { body = JSON.parse(raw); } catch { /* not JSON: keep the text */ }
    return { ok: res.ok, status: res.status, headers: res.headers, text: async () => raw, body };
}

/** A locked mailbox (409) and an unfinished sync (202) are both temporary. */
async function retryWhileBusy(
    request: () => Promise<NcResponse>,
    delays: readonly number[],
    wait: (ms: number) => Promise<unknown>,
): Promise<ReadResponse> {
    let res = await readOnce(await request());
    for (const ms of delays) {
        if (res.status !== 409 && res.status !== 202) break;
        await wait(ms);
        res = await readOnce(await request());
    }
    return res;
}

function isNotCached(res: ReadResponse): boolean {
    if (res.status === 428) return true;
    if (res.status !== 400 || !res.body || typeof res.body !== 'object') return false;
    const data = (res.body as { data?: { type?: unknown } }).data;
    return typeof data?.type === 'string' && data.type.endsWith(NOT_CACHED);
}

/** The keys Mail's FilterStringParser reads; any other word is free text. */
const FILTER_KEYS = new Set(['from', 'to', 'cc', 'bcc', 'subject', 'body', 'is', 'not', 'tags', 'start', 'end', 'match', 'mentions', 'flags']);
/** Gmail-style spellings a model writes, in Mail's own words. */
const ALIASES: Record<string, string> = { 'has:attachment': 'flags:attachments', 'has:attachments': 'flags:attachments' };

/** Words of a query; a "quoted phrase" (also after `key:`) stays one word, without its quotes. */
function splitQuery(query: string): string[] {
    const words: string[] = [];
    let word = '';
    let quoted = false;
    for (const ch of query) {
        if (ch === '"') { quoted = !quoted; continue; }
        if (!quoted && (ch === ' ' || ch === '\t' || ch === '\n')) {
            if (word) words.push(word);
            word = '';
            continue;
        }
        word += ch;
    }
    if (word) words.push(word);
    return words;
}

/**
 * A query in Mail's filter syntax. Mail splits the filter on spaces, ignores
 * every word without a `key:` and URL-decodes each value: free text sent as is
 * filtered nothing and answered the newest mail. Free text becomes what the
 * Mail UI's search box sends (SearchMessages.vue): the phrase in subject, from
 * or to (`match:anyof`); next to explicit operators it narrows the subject.
 */
export function toMailFilter(query: string | undefined): string {
    const terms: string[] = [];
    const free: string[] = [];
    let explicitText = false;
    let hasMatch = false;
    for (const word of splitQuery(query ?? '')) {
        const alias = ALIASES[word.toLowerCase()];
        if (alias) { terms.push(alias); continue; }
        const colon = word.indexOf(':');
        const key = colon > 0 ? word.slice(0, colon).toLowerCase() : '';
        if (!FILTER_KEYS.has(key)) { free.push(word); continue; }
        const value = word.slice(colon + 1);
        if (!value) continue;
        terms.push(`${key}:${encodeURIComponent(value)}`);
        if (['from', 'to', 'cc', 'bcc', 'subject', 'body'].includes(key)) explicitText = true;
        if (key === 'match') hasMatch = true;
    }
    if (free.length) {
        const phrase = encodeURIComponent(free.join(' '));
        if (explicitText) terms.push(`subject:${phrase}`);
        else terms.push(`subject:${phrase}`, `from:${phrase}`, `to:${phrase}`);
        if (!hasMatch) terms.push(explicitText ? 'match:allof' : 'match:anyof');
    }
    return terms.join(' ');
}

/** The messages of a successful answer: an array from the cache read, `newMessages` from a sync. */
export function messagesOf(body: unknown): unknown[] | null {
    if (Array.isArray(body)) return body;
    if (!body || typeof body !== 'object' || ('error' in body && body.error)) return null;
    const b = body as { newMessages?: unknown, messages?: unknown };
    if (Array.isArray(b.newMessages)) return b.newMessages;
    if (Array.isArray(b.messages)) return b.messages;
    return null;
}

/** Read single messages from the cache already refreshed by a poll.
 * Mail's pagination cursor is the sent time, not a message id. */
export async function cachedMailPage(ctx: Mailbox, mailboxId: string | number, limit: number, cursor: number | null, filter = '') {
    const params = new URLSearchParams({ mailboxId: String(mailboxId), limit: String(limit), view: 'singleton' });
    if (cursor !== null) params.set('cursor', String(cursor));
    if (filter) params.set('filter', filter);
    const read = () => ctx.fetch(api(ctx.baseUrl, `/messages?${params}`), { headers: baseHeaders });
    const cached = await retryWhileBusy(read, LOCK_RETRY_DELAYS_MS, sleep);
    if (!isNotCached(cached) || cursor !== null) return cached;
    // Newly created folders may have no cache yet. Only use singleton GET
    // results for a batch, even when sync returned a threaded first page.
    const { sync } = mailboxRequests({ mailboxId, limit }, ctx, '', false);
    const initial = await retryWhileBusy(sync(true), LOCK_RETRY_DELAYS_MS, sleep);
    if (!initial.ok || initial.status === 202) return initial;
    return retryWhileBusy(read, LOCK_RETRY_DELAYS_MS, sleep);
}

function messageTime(row: unknown): number {
    const data = row as { dateInt?: unknown, date?: unknown } | null;
    const time = Number(data?.dateInt ?? data?.date);
    return Number.isFinite(time) ? time : 0;
}

/** Cache searches follow the mailbox sort preference. Sync batches are newest first. */
export function mailSearchPage(rows: Record<string, unknown>[], {
    fromSync, limit, cursor, cursorAfterId, cursorOrder,
}: { fromSync?: boolean, limit: number, cursor?: number, cursorAfterId?: number, cursorOrder?: string }) {
    const order = cursorOrder || (!fromSync && messageTime(rows[0]) < messageTime(rows.at(-1)) ? 'oldest' : 'newest');
    const orderFactor = order === 'oldest' ? 1 : -1;
    const id = (row: Record<string, unknown>) => Number(row.databaseId ?? row.id);
    const ordered = [...rows].sort((a, b) => orderFactor * (messageTime(a) - messageTime(b)) || id(a) - id(b));
    const remaining = cursorAfterId == null ? ordered : ordered.filter(row =>
        orderFactor * (messageTime(row) - Number(cursor)) > 0
            || (messageTime(row) === Number(cursor) && id(row) > Number(cursorAfterId)));
    // The server can split a timestamp group in arbitrary ID order. Leave
    // the last second of a full provider window for a fresh overlapping read.
    const capped = fromSync ? rows.length === FIRST_PAGE_SIZE || rows.length === 100 : rows.length === 100;
    const complete = capped ? remaining.filter(row => messageTime(row) !== messageTime(ordered.at(-1))) : remaining;
    const selected = complete.slice(0, limit);
    const boundary = selected.at(-1);
    const more = remaining.length >= limit || capped;
    const orderChanged = cursorAfterId != null && rows.some(row => orderFactor * (messageTime(row) - Number(cursor)) < 0);
    return { selected, boundary: more ? boundary : undefined, order, orderChanged,
        blocked: capped && !selected.length };
}

function mailboxRequests(args: MailSearchArgs, ctx: Mailbox, filter: string, polling: boolean) {
    const sync = (init: boolean) => () => ctx.fetch(api(ctx.baseUrl, `/mailboxes/${encodeURIComponent(String(args.mailboxId))}/sync`), {
        method: 'POST',
        headers: { ...baseHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            ids: !init && args.pollAfterId ? [args.pollAfterId] : [],
            lastMessageTimestamp: null, init, sortOrder: 'newest',
            ...(polling ? { view: 'singleton' } : { query: filter || undefined }),
        }),
    });
    const params = new URLSearchParams({ mailboxId: String(args.mailboxId), limit: String(args.limit), view: 'singleton' });
    if (filter) params.set('filter', filter);
    const cacheRead = () => ctx.fetch(api(ctx.baseUrl, `/messages?${params}`), { headers: baseHeaders });
    return { sync, cacheRead };
}

// Only a successful, complete, empty sync may fall back to the cached page.
// Busy, failed and unrecognised responses carry information the caller needs.
function emptySync(response: ReadResponse): boolean {
    return response.ok && response.status !== 202 && messagesOf(response.body)?.length === 0;
}

async function syncSearchPage(firstPage: boolean, sync: (init: boolean) => Promise<ReadResponse>) {
    const initial = await sync(!firstPage);
    const cold = firstPage && isNotCached(initial);
    return { synced: cold ? await sync(true) : initial, cold };
}

/**
 * Searches one mailbox. Answers the last response, its body already read
 * (`body`, and `text()` again for the shared error mapping). Throws what the
 * fetch throws (a time-out is the caller's to word).
 */
export async function fetchMailSearch(
    args: MailSearchArgs,
    ctx: Mailbox,
    opts: { delays?: readonly number[], wait?: (ms: number) => Promise<unknown> } = {},
): Promise<ReadResponse> {
    const delays = opts.delays ?? LOCK_RETRY_DELAYS_MS;
    const wait = opts.wait ?? sleep;
    const filter = toMailFilter(args.query);
    const polling = args.pollAfterId !== undefined;
    // A small UI limit cannot determine the cache order or resolve ties.
    // Keep the original requested limit for deciding which sync to use.
    const window = !polling && !filter ? { ...args, limit: 100 } : args;
    const { sync, cacheRead } = mailboxRequests(window, ctx, filter, polling);
    if (filter) {
        const cached = await retryWhileBusy(cacheRead, delays, wait);
        if (!isNotCached(cached)) return cached;
    }
    const firstPage = !filter && (polling || args.limit <= FIRST_PAGE_SIZE);
    const { synced, cold } = await syncSearchPage(firstPage, init => retryWhileBusy(sync(init), delays, wait));
    // Older versions supply the messages here. Never hide a failed or malformed sync behind a stale cache.
    if (!emptySync(synced)) return { ...synced, fromSync: true };
    // An empty incremental poll is authoritative. Reading the default page
    // here would throw away the anchor and could skip a pending change.
    if (polling && !cold) return synced;
    // On a cold first page, request newest first again. GET /messages follows the user's
    // display order, so its first result could be the oldest mail in the inbox.
    return cold ? { ...await retryWhileBusy(sync(false), delays, wait), fromSync: true } : retryWhileBusy(cacheRead, delays, wait);
}
