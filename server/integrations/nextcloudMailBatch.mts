import { createHash, randomUUID } from 'node:crypto';
import { cachedMailPage, messagesOf, toMailFilter } from './nextcloudMailSearch.mts';
import { isMailId, hasMessageId, mailError } from './nextcloudMailShapes.js';
import { request, moveMail } from './nextcloudMailManage.js';
import type { NcAuth } from './nextcloudClient.types.js';

type Context = NcAuth & { userId: string };
type Boxes = { mailboxId: number, destMailboxId?: number };
type Args = Boxes & { cursor?: number, query?: string, action: 'move' | 'seen' | 'flagged', value?: boolean, planId?: string, dryRun?: boolean };
type Row = Record<string, unknown>;
type Item = ReturnType<typeof envelope>;
type Change = { id: number, flags: Record<string, boolean> };
type Receipt = { scope: string, expires: number, changes: (string | Change)[] };

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const owner = (ctx: Context) => [ctx.userId, ctx.uid, ctx.baseUrl];
const idOf = (row: Row) => Number(row.databaseId ?? row.id);
const identity = (row: Row) => row.messageId && row.dateInt ? hash([row.messageId, row.dateInt]) : null;
// Receipts contain hashes or numeric ids and flags only. Losing a worker
// invalidates its receipts. Never infer an undo from a model-supplied list.
const receipts = new Map<string, Receipt>();

function envelope(row: Row) {
    const from = (Array.isArray(row.from) ? row.from[0] : row.from) as { email?: string, label?: string } | undefined;
    const flags = row.flags as { seen?: boolean, flagged?: boolean } | undefined;
    return {
        id: idOf(row), fingerprint: identity(row), sender: String(from?.email || from?.label || '(unknown)').toLowerCase(),
        seen: flags?.seen, flagged: flags?.flagged,
    };
}

// Mail uses an exclusive timestamp in the user's preferred sort direction.
// Overlap the last second within a window and deduplicate by database id.
function pageBoundary(rows: Row[]) {
    const first = Number(rows[0].dateInt);
    const last = Number(rows.at(-1)!.dateInt);
    const valid = isMailId(first) && isMailId(last) && first !== last;
    return { last, next: valid ? last + Math.sign(first - last) : null };
}

function windowEnd(items: Map<number, Item>, rows: Row[], last: number) {
    // Let the next window count the entire final second.
    for (const row of rows) if (Number(row.dateInt) === last) items.delete(idOf(row));
}

async function scan(ctx: Context, mailboxId: number, filter: string, cursor: number | null = null, maxPages = 50) {
    const items = new Map<number, Item>();
    for (let page = 0; page < maxPages; page++) {
        const res = await cachedMailPage(ctx, mailboxId, 100, cursor, filter);
        if (!res.ok) return mailError(res, ctx.authError, 'scan');
        const rows = res.status === 200 && messagesOf(res.body);
        if (!rows || !rows.every(hasMessageId)) return { error: 'Mail cache unavailable. Sync the mailbox first.' };
        for (const row of rows) {
            if (Number(row.mailboxId) !== Number(mailboxId)) return { error: 'Unverified source mailbox.' };
            items.set(idOf(row), envelope(row));
        }
        if (rows.length < 100) return { items: [...items.values()], nextCursor: null };
        const { last, next } = pageBoundary(rows);
        if (!next || next === cursor) return { error: 'Ambiguous Mail timestamp boundary. Narrow the search.' };
        if (page + 1 === maxPages) windowEnd(items, rows, last);
        cursor = next;
    }
    return { items: [...items.values()], nextCursor: cursor };
}

function summary(items: Item[]) {
    const counts = new Map<string, number>();
    let unread = 0;
    for (const item of items) {
        counts.set(item.sender, (counts.get(item.sender) || 0) + 1);
        if (item.seen === false) unread++;
    }
    const senders = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 100).map(([sender, count]) => ({ sender, count }));
    return { count: items.length, unread, distinctSenders: counts.size, senders };
}

export async function stats({ mailboxId, query, cursor }: Boxes & { query?: string, cursor?: number }, ctx: Context) {
    if (!isMailId(mailboxId) || (cursor != null && !isMailId(cursor))) return { error: 'Invalid mailboxId or cursor.' };
    const stats = await request(ctx, 'GET', `/mailboxes/${mailboxId}/stats`, undefined);
    if ('error' in stats) return stats;
    const page = await scan(ctx, mailboxId, toMailFilter(query), cursor);
    if ('error' in page) return page;
    return { mailbox: stats.data, ...summary(page.items), nextCursor: page.nextCursor };
}

function remember(ctx: Context, mailboxId: number, destMailboxId: number | null, changes: Receipt['changes']) {
    if (!changes.length) return null;
    const token = randomUUID();
    const now = Date.now();
    for (const [key, value] of receipts) if (value.expires <= now) receipts.delete(key);
    if (receipts.size >= 128) receipts.delete(receipts.keys().next().value!);
    receipts.set(token, { scope: hash([owner(ctx), mailboxId, destMailboxId]), changes, expires: now + 900000 });
    return token;
}

async function apply<T extends { id: number }>(ctx: Context, items: T[], destMailboxId: number | null,
    flagsFor: ((item: T) => Record<string, boolean>) | null) {
    const completed: T[] = [];
    const failures: { id: number, error: string }[] = [];
    const started = Date.now();
    for (let offset = 0; offset < items.length; offset += 4) {
        if (Date.now() - started > 45000 || failures.length >= 4) break;
        await Promise.all(items.slice(offset, offset + 4).map(async item => {
            try {
                const result = destMailboxId
                    ? await moveMail({ messageId: item.id, destMailboxId }, ctx)
                    : await request(ctx, 'PUT', `/messages/${item.id}/flags`, { flags: flagsFor!(item) });
                if ('error' in result && result.error) failures.push({ id: item.id, ...result, error: result.error });
                else completed.push(item);
            } catch {
                failures.push({ id: item.id, error: 'Unconfirmed result. Check the mailbox before retrying.' });
            }
        }));
    }
    const skipped = items.length - completed.length - failures.length;
    return { completed, result: { success: completed.length === items.length, changed: completed.length, failures, skipped,
        ...(failures.length || skipped ? { error: 'Incomplete batch. Check failures and preview again.' } : {}) } };
}

function uniqueByHeader(items: Item[]) {
    const byHeader = new Map<string, Item | null>();
    for (const item of items) {
        const key = item.fingerprint;
        if (key) byHeader.set(key, byHeader.has(key) ? null : item);
    }
    return byHeader;
}

async function moveBatch(ctx: Context, items: Item[], mailboxId: number, destMailboxId: number) {
    const before = await scan(ctx, destMailboxId, '');
    if ('error' in before) return before;
    const existing = uniqueByHeader(before.items);
    const unique = uniqueByHeader(items);
    const { completed, result } = await apply(ctx, items, destMailboxId, null);
    // Mail returns no destination id. Never reverse an existing or ambiguous match.
    const changes = before.nextCursor ? [] : completed
        .filter(item => item.fingerprint && unique.get(item.fingerprint) && !existing.has(item.fingerprint))
        .map(item => item.fingerprint!);
    return { ...result, undoToken: remember(ctx, mailboxId, destMailboxId, changes), undoCandidates: changes.length };
}

function validateBatch(args: Args) {
    const { mailboxId, action, destMailboxId, value } = args;
    if (!isMailId(mailboxId) || !['move', 'seen', 'flagged'].includes(action)) return { error: 'Invalid mailbox or action.' };
    if (action === 'move' ? !isMailId(destMailboxId) || Number(destMailboxId) === Number(mailboxId)
        : typeof value !== 'boolean' || destMailboxId != null) return { error: 'Provide a different destination for move or a boolean flag value.' };
    if (args.cursor != null && !isMailId(args.cursor)) return { error: 'Invalid cursor.' };
    return null;
}

export async function bulk(args: Args, ctx: Context) {
    const { mailboxId, destMailboxId, action, query, value, planId, dryRun } = args;
    const invalid = validateBatch(args);
    if (invalid) return invalid;
    const filter = toMailFilter(query);
    if (query && !filter) return { error: 'Empty filter. Check the search terms.' };
    const page = await scan(ctx, mailboxId, filter, args.cursor, 10);
    if ('error' in page) return page;
    const items = page.items.filter(item => action === 'move' || item[action] !== value);
    if (action !== 'move' && items.some(item => typeof item[action] !== 'boolean')) return { error: 'Missing original flags.' };
    const digest = hash([owner(ctx), mailboxId, destMailboxId, action, value, filter, args.cursor, items]);
    if (dryRun !== false) return { dryRun: true, planId: digest, ...summary(items), nextCursor: page.nextCursor };
    if (planId !== digest) return { error: 'Selection changed or missing preview. Run dryRun again.' };
    if (action === 'move') return moveBatch(ctx, items, mailboxId, destMailboxId!);
    const { completed, result } = await apply(ctx, items, null, () => ({ [action]: value! }));
    const changes = completed.map(item => ({ id: item.id, flags: { [action]: item[action]! } }));
    return { ...result, undoToken: remember(ctx, mailboxId, null, changes) };
}

export async function undo({ mailboxId, destMailboxId, undoToken }: Boxes & { undoToken: string }, ctx: Context) {
    const receipt = receipts.get(undoToken);
    if (!receipt || receipt.expires <= Date.now() || receipt.scope !== hash([owner(ctx), mailboxId, destMailboxId])) {
        return { error: 'Unknown or expired undo token for these mailboxes.' };
    }
    const page = await scan(ctx, destMailboxId || mailboxId, '');
    if ('error' in page) return page;
    if (page.nextCursor) return { error: 'Cannot verify the entire mailbox for undo.' };
    const byHeader = uniqueByHeader(page.items);
    const ids = new Set(page.items.map(item => item.id));
    const items: Change[] = [];
    for (const change of receipt.changes) {
        if (typeof change === 'string') {
            const match = byHeader.get(change);
            if (match) items.push({ id: match.id, flags: {} });
        } else if (ids.has(change.id)) items.push(change);
    }
    if (items.length !== receipt.changes.length) return { error: 'Missing or ambiguous messages. Check mailbox sync before undo.' };
    if (!receipts.delete(undoToken)) return { error: 'Undo already used.' };
    return (await apply(ctx, items, destMailboxId ? mailboxId : null, item => item.flags)).result;
}
