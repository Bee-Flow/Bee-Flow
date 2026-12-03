/**
 * Microsoft 365 OneDrive triggers ("New OneDrive file", "OneDrive file
 * changed") decided from the drive's delta feed.
 *
 * Why the delta and not the change notification itself: Graph accepts only the
 * `updated` change type on a drive root subscription, and a drive notification
 * carries no item ("Drive root item and list change notifications support only
 * the updated changeType", subscription resource type, Graph v1.0). It says
 * that something in the drive changed, never what, nor whether it is new. The
 * notification is a hint; what happened is read from
 * `/me/drive/root/delta`, which returns the latest state of every item that
 * changed since the cursor.
 *
 * file.new: an item fires when it is a file (not a folder, not deleted), its
 *   `createdDateTime` lies at or after the moment this trigger anchored, it was
 *   created within the last NEW_WINDOW_MS, and it has not fired before. The ids
 *   that fired stay in the cursor until their window has closed, so an edit of
 *   a new file (another delta row for the same id) never fires it again, and
 *   an edit of an older file has a createdDateTime before the anchor or the
 *   window. Conservative on purpose: a file without a createdDateTime, or one
 *   moved in from elsewhere (it keeps its old creation time), does not fire.
 *   This row is polled whether or not the Graph subscription exists: a push
 *   only makes it due sooner (routes/automation/events.js), so a refused
 *   subscription (a work account without Files.Read.All, no public URL) leaves
 *   the trigger working on the polling tick.
 * file.changed: delivered by the Graph push while the subscription is live
 *   (the notification fires the automation, as it always did). When there is
 *   none (never created, or expired), this poller fires one event per changed
 *   file instead, so the trigger keeps working without push. With a live
 *   subscription it reads nothing and drops its cursor, so a change never
 *   fires twice, also not when polling resumes after the subscription lapsed.
 *
 * Both rest on msgraph rows in webhook mode being due for the crash-recovery
 * poll: the Graph route does not stamp lastPushAt, so getPollingSubscriptions
 * selects them on every tick (stores/automationStore/subscriptions.js).
 *
 * The cursor is `{ l, a, fired }`: the next or delta link to read, the instant
 * the trigger anchored (ISO), and the file ids that fired (id → createdDateTime
 * in ms). A stored link is only ever followed when it is a Graph v1.0 URL: it
 * is sent with the bearer token. An expired delta token (410) re-anchors and
 * fires nothing for that tick.
 *
 * Everything from the server's import cycle arrives through `ctx`, so this
 * module stays a leaf.
 */

import { createRequire } from 'node:module';
import { hasLivePush } from './msGraphPush.mts';

export { hasLivePush };

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../telemetry/log.js') as { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };

export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
/** A file counts as new for this long after its creation. */
export const NEW_WINDOW_MS = 24 * 60 * 60_000;
/** Delta pages one tick reads at most; the rest come on the next tick. */
export const DELTA_PAGES_PER_TICK = 5;
/** File ids kept in the cursor at most. */
const MAX_FIRED = 500;
const DELTA_SELECT = 'id,name,size,file,folder,deleted,createdDateTime,lastModifiedDateTime,webUrl,parentReference';
const ANCHOR_PATH = `/me/drive/root/delta?token=latest&$select=${DELTA_SELECT}`;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/;

export interface DriveCursor { l: string; a: string; fired: Record<string, number> }

interface DriveItem {
    id?: unknown; name?: unknown; size?: unknown; webUrl?: unknown;
    file?: { mimeType?: unknown } | null; folder?: unknown; deleted?: unknown;
    createdDateTime?: unknown; lastModifiedDateTime?: unknown;
    parentReference?: { driveId?: unknown } | null;
}
interface DeltaPage { value?: DriveItem[]; '@odata.nextLink'?: unknown; '@odata.deltaLink'?: unknown }
type GraphFetch = (path: string, session: unknown) => Promise<DeltaPage | null | undefined>;

export interface MsGraphDrivePollerCtx {
    store: () => { updateSubscription: (id: string, patch: Record<string, unknown>) => Promise<unknown> };
    microsoftSession: (session: unknown, userId: string, opts: { needsSharedMailbox: boolean }) => Promise<{ accessToken?: string | null; oauthProvider?: string | null } | null>;
    msGraphClient: () => { graphFetch: GraphFetch };
}

export interface DrivePolledSub {
    id: string;
    userId: string;
    eventType?: string;
    lastCursor?: string | null;
    externalRef?: string | null;
    expiresAt?: string | null;
}

/** A link this poller may send the bearer to: Graph v1.0 and nothing else. */
export function isGraphLink(link: unknown): link is string {
    return typeof link === 'string' && link.startsWith(`${GRAPH_BASE}/`);
}

/** A stored cursor, or null when there is none (or it is not one of ours). */
export function parseDriveCursor(raw: unknown): DriveCursor | null {
    if (typeof raw !== 'string' || !raw.startsWith('{')) return null;
    try {
        const c = JSON.parse(raw) as { l?: unknown; a?: unknown; fired?: unknown };
        if (!isGraphLink(c?.l) || typeof c.a !== 'string' || !ISO_RE.test(c.a)) return null;
        const fired: Record<string, number> = {};
        if (c.fired && typeof c.fired === 'object') {
            for (const [id, at] of Object.entries(c.fired as Record<string, unknown>)) {
                if (typeof at === 'number' && Number.isFinite(at)) fired[id] = at;
            }
        }
        return { l: c.l, a: c.a, fired };
    } catch {
        return null;
    }
}

/** The cursor to store: ids whose window has closed are dropped, the newest MAX_FIRED kept. */
export function formatDriveCursor(cursor: DriveCursor, nowMs: number): string {
    const live = Object.entries(cursor.fired).filter(([, created]) => nowMs - created <= NEW_WINDOW_MS + 60 * 60_000);
    live.sort((x, y) => y[1] - x[1]);
    return JSON.stringify({ l: cursor.l, a: cursor.a, fired: Object.fromEntries(live.slice(0, MAX_FIRED)) });
}

/** A live file of the delta (not a folder, not deleted, with an id), or null. */
function liveFile(item: DriveItem): (DriveItem & { id: string }) | null {
    if (!item || typeof item.id !== 'string' || !item.id) return null;
    if (item.deleted || item.folder || !item.file) return null;
    return item as DriveItem & { id: string };
}

/** The payload a OneDrive event fires with: the shape of a Graph notification, plus the file. */
export function driveEvent(item: DriveItem & { id: string }, changeType: 'created' | 'updated', subscriptionId: string | null) {
    const str = (v: unknown) => (typeof v === 'string' ? v : null);
    return {
        subscriptionId,
        changeType,
        resource: 'me/drive/root',
        resourceData: { id: item.id, '@odata.type': '#Microsoft.Graph.DriveItem' },
        name: str(item.name),
        webUrl: str(item.webUrl),
        mimeType: str(item.file?.mimeType),
        size: typeof item.size === 'number' ? item.size : null,
        createdDateTime: str(item.createdDateTime),
        lastModifiedDateTime: str(item.lastModifiedDateTime),
        driveId: str(item.parentReference?.driveId),
    };
}

/**
 * Is this item a new file for a trigger anchored at `anchorMs`? Pure: the
 * caller records the id in `fired` when it fires.
 */
export function isNewFile(item: DriveItem & { id: string }, anchorMs: number, fired: Record<string, number>, nowMs: number): number | null {
    if (Object.hasOwn(fired, item.id)) return null;
    const created = typeof item.createdDateTime === 'string' ? Date.parse(item.createdDateTime) : NaN;
    if (!Number.isFinite(created) || created < anchorMs || nowMs - created > NEW_WINDOW_MS) return null;
    return created;
}

/**
 * One tick's read: the pages after the cursor, the events they fire and the
 * cursor to store. Pure apart from the Graph call it is handed.
 */
export async function pollDelta(fetch: (link: string) => Promise<DeltaPage | null | undefined>, kind: 'file.new' | 'file.changed', cursor: DriveCursor, subscriptionId: string | null, nowMs: number) {
    const anchorMs = Date.parse(cursor.a);
    const fired = { ...cursor.fired };
    const events = [];
    let link = cursor.l;
    for (let page = 0; page < DELTA_PAGES_PER_TICK; page++) {
        const data = await fetch(link);
        for (const raw of data?.value || []) {
            const item = liveFile(raw);
            if (!item) continue;
            if (kind === 'file.changed') {
                events.push(driveEvent(item, 'updated', subscriptionId));
                continue;
            }
            const created = isNewFile(item, anchorMs, fired, nowMs);
            if (created === null) continue;
            fired[item.id] = created;
            events.push(driveEvent(item, 'created', subscriptionId));
        }
        const next = data?.['@odata.nextLink'];
        const delta = data?.['@odata.deltaLink'];
        if (isGraphLink(next)) { link = next; continue; }
        if (isGraphLink(delta)) link = delta;
        break;
    }
    return { events, cursor: { l: link, a: cursor.a, fired } };
}

function graphStatusOf(err: unknown): number | null {
    const status = (err as { graphStatus?: unknown })?.graphStatus;
    return typeof status === 'number' ? status : null;
}

export function createMsGraphDrivePollers(ctx: MsGraphDrivePollerCtx) {
    const poll = (kind: 'file.new' | 'file.changed') => async (sub: DrivePolledSub, session: unknown) => {
        const nowMs = Date.now();
        // A live subscription delivers file.changed itself; polling it as well would fire every change twice.
        // Its cursor is dropped, so polling that resumes later anchors anew instead of replaying what the push fired.
        if (kind === 'file.changed' && hasLivePush(sub, nowMs)) {
            if (sub.lastCursor) await ctx.store().updateSubscription(sub.id, { lastCursor: null });
            return [];
        }
        const ms = await ctx.microsoftSession(session, sub.userId, { needsSharedMailbox: false });
        if (!ms?.accessToken || ms.oauthProvider !== 'microsoft') {
            throw new Error('No Microsoft connection: connect Microsoft in Settings → Connections.');
        }
        const { graphFetch } = ctx.msGraphClient();
        const fetch = (link: string) => graphFetch(link, ms);
        const stored = parseDriveCursor(sub.lastCursor);
        const anchor = async (fired: Record<string, number>) => {
            // token=latest: only what changes from now on; nothing that was in the drive before fires.
            let link: string | null = null;
            let data = await fetch(ANCHOR_PATH);
            for (let page = 0; page < DELTA_PAGES_PER_TICK && data; page++) {
                if (isGraphLink(data['@odata.deltaLink'])) { link = data['@odata.deltaLink']; break; }
                if (!isGraphLink(data['@odata.nextLink'])) break;
                data = await fetch(data['@odata.nextLink']);
            }
            if (!link) throw new Error('Microsoft Graph gave no OneDrive change link.');
            const cursor: DriveCursor = { l: link, a: new Date(nowMs).toISOString(), fired };
            await ctx.store().updateSubscription(sub.id, { lastCursor: formatDriveCursor(cursor, nowMs) });
        };
        try {
            if (!stored) {
                await anchor({});
                log.info(`[TriggerBus] msgraph drive bootstrap sub ${sub.id} (${kind})`);
                return [];
            }
            const { events, cursor } = await pollDelta(fetch, kind, stored, sub.externalRef || null, nowMs);
            const next = formatDriveCursor(cursor, nowMs);
            if (next !== sub.lastCursor) await ctx.store().updateSubscription(sub.id, { lastCursor: next });
            return events;
        } catch (err) {
            const status = graphStatusOf(err);
            if (status === 410 && stored) {
                // The delta token expired: start again from now, keep the ids that fired.
                log.warn(`[TriggerBus] msgraph drive cursor expired for sub ${sub.id}; re-anchoring (changes in the gap do not fire)`);
                await anchor(stored.fired);
                return [];
            }
            if (status !== null) throw new Error(`Microsoft Graph could not read the OneDrive changes (HTTP ${status}).`);
            throw err;
        }
    };
    return {
        'file.new': poll('file.new'),
        'file.changed': poll('file.changed'),
    };
}
