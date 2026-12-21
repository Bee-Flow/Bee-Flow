import { createHash } from 'node:crypto';
import { claimUndo, rememberUndo, type Change } from './nextcloudMailUndoReceipt.mts';
import { cachedMailPage, messagesOf, toMailFilter } from './nextcloudMailSearch.mts';
import { isMailId, hasMessageId, mailError } from './nextcloudMailShapes.js';
import { request, moveMail } from './nextcloudMailManage.js';
import type { NcAuth } from './nextcloudClient.types.js';

type Context = NcAuth & { userId: string };
type Boxes = { mailboxId: number, destMailboxId?: number };
type Args = Boxes & { cursor?: number, query?: string, action: 'move' | 'seen' | 'flagged', value?: boolean, planId?: string, dryRun?: boolean };
type Row = Record<string, unknown>;
type Item = ReturnType<typeof envelope>;

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const owner = (ctx: Context) => [ctx.userId, ctx.uid, ctx.baseUrl];
const idOf = (row: Row) => Number(row.databaseId ?? row.id);
const identity = (row: Row) => row.messageId && row.dateInt ? hash([row.messageId, row.dateInt]) : null;
const undoScope = (ctx: Context, mailboxId: number, destMailboxId?: number) => hash([owner(ctx), Number(mailboxId), destMailboxId == null ? null : Number(destMailboxId)]);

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
    return { ...result, undoToken: await saveUndo(ctx, mailboxId, destMailboxId, changes), undoCandidates: changes.length };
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
    return { ...result, undoToken: await saveUndo(ctx, mailboxId, undefined, changes) };
}

async function saveUndo(ctx: Context, mailboxId: number, destMailboxId: number | undefined, changes: (string | Change)[]) {
    // The provider writes are already committed, even if the receipt store is unavailable.
    return rememberUndo(undoScope(ctx, mailboxId, destMailboxId), changes).catch(() => null);
}

async function undoMailbox(ctx: Context, mailboxId: number) {
    const page = await scan(ctx, mailboxId, '');
    if ('error' in page) return page;
    if (page.nextCursor) return { error: 'Cannot verify the entire mailbox for undo.' };
    return page;
}

function undoPlan(changes: (string | Change)[], destination: Item[], byHeader: ReturnType<typeof uniqueByHeader>,
    source: Item[], attempted: Set<string>) {
    const returned = uniqueByHeader(source);
    const flagsById = new Map(destination.map(item => [item.id, item]));
    const restored = new Set<string | Change>();
    const items: (Change & { change: string | Change })[] = [];
    for (const change of changes) {
        if (typeof change === 'string') {
            const match = byHeader.get(change);
            if (match && !returned.has(change)) {
                items.push({ id: match.id, flags: {}, change });
                attempted.add(change);
            } else if (!byHeader.has(change) && returned.get(change) && attempted.has(change)) {
                restored.add(change);
            }
        } else {
            const item = flagsById.get(change.id);
            if (!item) continue;
            if (Object.entries(change.flags).every(([flag, value]) => item[flag as 'seen' | 'flagged'] === value)) {
                restored.add(change);
            } else items.push({ ...change, change });
        }
    }
    return { items, restored };
}

function hasUnconfirmedMove(changes: (string | Change)[], byHeader: ReturnType<typeof uniqueByHeader>, attempted: Set<string>) {
    // Only a missing, previously attempted move has an uncertain outcome.
    // A small filtered move must not depend on scanning the entire inbox.
    return changes.some(change => typeof change === 'string' && attempted.has(change) && !byHeader.has(change));
}

async function undoSource(ctx: Context, { mailboxId, destMailboxId }: Boxes, changes: (string | Change)[],
    byHeader: ReturnType<typeof uniqueByHeader>, attempted: Set<string>) {
    if (!destMailboxId || !hasUnconfirmedMove(changes, byHeader, attempted)) return [];
    const page = await scan(ctx, mailboxId, '');
    if ('error' in page) return page;
    return page.nextCursor ? [] : page.items;
}

export async function undo({ mailboxId, destMailboxId, undoToken }: Boxes & { undoToken: string }, ctx: Context) {
    const claim = await claimUndo(undoToken, undoScope(ctx, mailboxId, destMailboxId)).catch(() => null);
    if (!claim) return { error: 'Unknown or expired undo token for these mailboxes.' };
    if ('busy' in claim) return { error: 'Undo is already in progress. Try again shortly.' };

    const { receipt } = claim;
    try {
        const destination = await undoMailbox(ctx, destMailboxId ?? mailboxId);
        if ('error' in destination) return destination;
        const attempted = new Set(receipt.attempted || []);
        const byHeader = uniqueByHeader(destination.items);
        const source = await undoSource(ctx, { mailboxId, destMailboxId }, receipt.changes, byHeader, attempted);
        if (!Array.isArray(source)) return source;
        const { items, restored } = undoPlan(receipt.changes, destination.items, byHeader, source, attempted);
        // Persist move candidates before writing, so a dropped response can be
        // reconciled across workers by checking both mailboxes on the next try.
        if (!await claim.prepare([...attempted])) return { error: 'Undo claim expired. Try again.' };
        const { completed, result } = await apply(ctx, items, destMailboxId ? mailboxId : null, item => item.flags);
        for (const { change } of completed) restored.add(change);
        const unverified = receipt.changes.length - items.length - (restored.size - completed.length);
        receipt.changes = receipt.changes.filter(change => !restored.has(change));
        return {
            ...result, success: receipt.changes.length === 0, changed: restored.size, skipped: result.skipped + unverified,
            ...(receipt.changes.length ? {
                error: 'Incomplete undo. Check mailbox sync and retry with the same undo token.',
                remaining: receipt.changes.length,
            } : {}),
        };
    } finally {
        await claim.finish();
    }
}
