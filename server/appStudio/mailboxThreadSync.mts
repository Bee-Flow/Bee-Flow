/**
 * A threaded mailbox distinguishes direct search hits from replies discovered
 * during backfill. Keep that cutoff stable while resuming a mailbox window.
 */
import type { MailboxProgress, MailboxWindow } from './mailboxSyncProgress.mts';
import type { SyncRun } from './connectorSync.js';
import type { NewRecords } from './mailboxNewRecordHook.mts';
import { fallback } from '../utils/bestEffort.js';

type Row = Record<string, unknown>;
type Grain = { rows?: Row[] };
type Grains = Grain[] | null;
type Progress = { offset: number; startedAt: string };

export function threadSweep({ connector, sync, claim }: SyncRun): MailboxProgress | null {
    if (connector.kind !== 'mailbox' || !connector.groupIntoThreads) return null;
    // A replacement discards the prior pass. It cannot safely rotate its rows.
    if ([sync, ...(sync.children || [])].some(t => t.mode === 'replace' || !t.keyField)) return null;
    return claim?.threadProgress || {
        offset: 0,
        startedAt: claim?.lastRunAt || claim?.startedAt || new Date().toISOString(),
    };
}

/** A delayed expansion can uncover mail from before this connector began
 * following threads. Store it as history. Only direct search hits and replies
 * that arrived since the initial sweep are new work. Keep indexes relative
 * to the original message grain for both attachments and hook records. */
export function expandedHistory(progress: MailboxProgress | null, searchCount: unknown, grains: Grains): Set<number> {
    const history = new Set<number>();
    if (!progress || typeof searchCount !== 'number' || !Number.isInteger(searchCount) || searchCount < 0) return history;
    const before = Date.parse(progress.startedAt);
    const messages = grains?.[1]?.rows || [];
    for (let i = searchCount; i < messages.length; i++) {
        const at = Date.parse(String(messages[i]?.received_at || ''));
        if (!Number.isFinite(at) || at <= before) history.add(i);
    }
    return history;
}

export function importGrains(grains: Grains, history: Set<number>): Grains {
    if (!grains || !history.size || !grains[2]?.rows) return grains;
    const copy = [...grains];
    copy[2] = { ...grains[2], rows: grains[2].rows.filter(row => !history.has(Number(row._parentIndex))) };
    return copy;
}

/** Only after releasing the claim. A slow or failed hook must leave the
 * successful sync intact. The first run populates the entire lookback. */
export async function newRecordHook(
    { app, model, connector, claim, deps }: SyncRun, news: NewRecords, messageIds: Array<string | null>, history: Set<number>,
    { window, grains }: { window?: MailboxWindow; grains?: Grains },
) {
    if (connector.kind !== 'mailbox' || !connector.onNewRecord) return null;
    if (window?.initial) {
        // Search is frozen, but a thread may already contain replies received
        // after the initial cutoff. Their first insertion is their only event.
        const cutoff = Date.parse(window.until);
        const fresh = new Set(messageIds.filter((_, i) => Date.parse(String(grains?.[1]?.rows?.[i]?.received_at)) >= cutoff));
        news = { thread: [], message: news.message.filter(row => fresh.has(row.id)) };
        if (!news.message.length) return null;
    } else if (claim && !claim.lastRunAt) return null;
    else if (history.size) {
        const old = new Set([...history].map(i => messageIds[i]));
        news = { ...news, message: news.message.filter(row => !old.has(row.id)) };
    }
    return deps.runNewRecordHook(app, model, connector, news).catch(e => fallback('appStudio/connectorSync:runNewRecordHook', e, null));
}

type ReadContext = {
    app: { id: string; userId: string };
    table: { key: string; fields?: Array<{ key?: string; sourcePath?: string }> };
    deps: { query: (owner: string, app: string, sql: string, params: string[]) => Promise<{ rows?: Row[] }> };
};
const qi = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** A later search-only pass can see an older subject and date than the
 * expansion already stored. Preserve that newer header without dropping or
 * reordering parent rows. Each message still links by its original position. */
export async function keepNewerHeaders({ app, table, deps }: ReadContext, rows: Row[]): Promise<Row[]> {
    const partial = rows.filter(t => t.thread_key && !('message_count' in t));
    const mapped = (source: string) => table.fields?.find(f => (f.sourcePath || f.key) === source)?.key;
    const key = mapped('thread_key');
    const date = mapped('last_message_at');
    if (!partial.length || !key || !date) return rows;
    const keys = partial.map(t => String(t.thread_key));
    const stored = await deps.query(app.userId, app.id,
        `SELECT ${qi(key)} AS k, ${qi(date)} AS at_time FROM ${qi(table.key)} WHERE ${qi(key)} IN (${keys.map(() => '?').join(', ')})`, keys);
    const latest = new Map((stored.rows || []).map(r => [r.k, Date.parse(String(r.at_time))]));
    return rows.map(t => {
        const at = latest.get(t.thread_key);
        if (at === undefined || !Number.isFinite(at) || 'message_count' in t || Date.parse(String(t.last_message_at)) >= at) return t;
        return { thread_key: t.thread_key };
    });
}
