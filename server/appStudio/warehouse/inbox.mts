/**
 * The INBOX of a push source: a system that has new rows sends them to the source's address, and a
 * load run applies them to the raw table within seconds (the worker ticks every STUDIO_WH_TICK_MS,
 * 5 s). Routes: routes/studioWarehouseInbox.mts (the address, no session; beside the organisation's declaration at /api/studio-warehouse) and the owner's
 * `POST /:id/warehouse/sources/:sourceId/inbox` (makes or rotates the secret).
 *
 * THE ADDRESS AND THE SECRET. A push source has an address `/api/studio-warehouse/inbox/<inboxId>`
 * and a secret, made when the owner asks for them (`issueInbox`). The secret is shown once; only its
 * sha-256 is stored, and a delivery sends it as `Authorization: Bearer <secret>`. The hashes are
 * compared in constant time (`timingSafeEqual`), also for an address nobody made (against a hash
 * nobody has), so a caller cannot tell a wrong secret from an unknown address: both are the same 404,
 * and so are a source that is not confirmed, paused, or of an organisation whose warehouse is off.
 *
 * WHAT A DELIVERY CAN DO. Add events to the inbox of ONE source, the one the address row names
 * (nothing in the request names an app, a source or a table). It takes from the body only the
 * columns of that source's raw table (inboxRules.mts keptOf), the key columns and the version column
 * must be there, and it is accepted whole or refused whole. A delivery never runs anything: it
 * queues one load of the source (one at a time per table), and that load, as the owner, writes the
 * raw table through the bulk write guard.
 *
 * ORDER. A copy of a row is written only when its version (`load.version`) is newer than the one in
 * the table (bulkWriteGuard.mts `newer`), whatever order the events arrive and are applied in, so
 * any order of any number of events ends in the newest version of each row.
 *
 * NO EVENT IS SKIPPED OR DROPPED UNAPPLIED. An event's number (`seq`) is taken at insert but seen
 * by others only at commit. Deliveries of one source therefore take a lock of that source until
 * they commit (one at a time), so the events of a source become visible in the order of their
 * numbers and a reader paging by number never passes one that shows up later. And the run that
 * applied events drops exactly the events it read, by their numbers, never a range.
 *
 * THE ROOM. The number of waiting events is kept per source with the events (inboxCopy.mts), so a
 * delivery checks the room of the app's inbox from a few rows, not by counting the events.
 *
 * LIMITS (env, 0 = unlimited): STUDIO_WH_INBOX_RPM (600 deliveries per address per minute),
 * STUDIO_WH_INBOX_BODY_MAX_BYTES (1 MiB), STUDIO_WH_INBOX_MAX_EVENTS (1000 per delivery),
 * STUDIO_WH_INBOX_MAX_PENDING (1,000,000 events waiting per app), STUDIO_WH_INBOX_MAX_CELL_CHARS
 * (20000 characters per text), STUDIO_WH_INBOX_DAYS (7: an event nobody applied is dropped).
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';

import { isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { eventsOf, keptOf, normalizedVersion, versionKindOf } from './inboxRules.mts';
import { onLoadFinished, type LoadFinished } from './loadEvents.mts';
import type { LoadApp, SourceReader } from './loadRun.mts';
import { ensureHiddenTables } from './hiddenTables.mts';
import { countStored, dropInboxRows, oldestWaitingIn, waitingInApp } from './inboxCopy.mts';
import { keyOfRow } from './rawRows.mts';
import { sourceBlock } from './sourceState.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;
type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes?: number }>;
type TxRun = (sql: string, params?: unknown[]) => Promise<{ rows: Obj[]; changes: number }>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export const INBOX_PATH = '/api/studio-warehouse/inbox';

export function inboxLimits() {
    return {
        rpm: envInt('STUDIO_WH_INBOX_RPM', 600, { min: 0 }),
        bodyMaxBytes: envInt('STUDIO_WH_INBOX_BODY_MAX_BYTES', 1024 * 1024, { min: 0 }),
        maxEvents: envInt('STUDIO_WH_INBOX_MAX_EVENTS', 1000, { min: 0 }),
        maxPending: envInt('STUDIO_WH_INBOX_MAX_PENDING', 1_000_000, { min: 0 }),
        maxCell: envInt('STUDIO_WH_INBOX_MAX_CELL_CHARS', 20_000, { min: 0 }),
        pageRows: envInt('STUDIO_WH_INBOX_PAGE_ROWS', 5000, { min: 1 }),
    };
}

// ── The endpoint row ────────────────────────────────────────────────────────────────────────

export type Endpoint = { inboxId: string; appId: string; sourceId: string; secretHash: string };

const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest();
const newInboxId = (): string => `inb_${randomBytes(12).toString('hex')}`;
const newSecret = (): string => `bfi_${randomBytes(32).toString('hex')}`;
/** A key no caller knows: an address nobody made is compared against it, so it costs what a made one costs. */
const DECOY_HASH = sha256(randomBytes(32).toString('hex'));

/** Is the secret the one whose hash `expected` is? Constant time over the two digests. */
export function secretFits(given: string, expectedHex: string | null): boolean {
    const want = expectedHex && /^[0-9a-f]{64}$/.test(expectedHex) ? Buffer.from(expectedHex, 'hex') : DECOY_HASH;
    const same = timingSafeEqual(sha256(given), want);
    return same && want !== DECOY_HASH;
}

export interface InboxDeps {
    /** The address row of an inbox by its id, or null. */
    endpointById(inboxId: string): Promise<Endpoint | null>;
    /** The address row of a source, made or replaced with this secret hash: its id and whether it was a replacement. */
    saveEndpoint(appId: string, sourceId: string, newId: string, secretHash: string): Promise<{ inboxId: string; rotated: boolean }>;
    getApp(appId: string): Promise<{ id: string; userId: string; organizationId: string | null } | null>;
    getModel(app: { id: string; userId: string }): Promise<Obj | null>;
    sourceBlock(appId: string, sourceId: string, ownerId: string): Promise<'unconfirmed' | 'paused' | null>;
    /** Why a load of this app may not run now (the warehouse is off, the owner is gone, the data is not on Postgres), or null. */
    refusal(app: { id: string; userId: string; organizationId: string | null }): Promise<string | null>;
    transaction<T>(app: { id: string; userId: string }, fn: (run: TxRun) => Promise<T>): Promise<T>;
    enqueue(job: { appId: string; orgId: string | null; tableId: string; sourceId: string }): Promise<unknown>;
    take(key: string, max: number): Promise<{ ok: true } | { ok: false; retryAfterSecs: number }>;
    audit(action: string, app: { id: string; organizationId: string | null }, actor: string | null, details: Obj): Promise<unknown>;
}

const limiters = new Map<number, { take: (key: string) => Promise<{ ok: true } | { ok: false; retryAfterSecs: number }> }>();

export function realInboxDeps(): InboxDeps {
    const run: Run = (sql, params) => (nodeRequire('../../db') as { run: Run }).run(sql, params);
    const ready = () => (nodeRequire('../../stores/studioAppData/schema') as { initDB: () => Promise<unknown> }).initDB();
    const readers = () => (nodeRequire('../triggers/unattendedIdentity.mts') as typeof import('../triggers/unattendedIdentity.mts')).unattendedReaders();
    const store = () => nodeRequire('../../stores/studioAppDataStore') as { getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null> };
    const getApp: InboxDeps['getApp'] = async (appId) => {
        const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<{ id: string; userId: string; organizationId?: string | null } | null> }).getStudioApp(appId);
        return app ? { id: app.id, userId: app.userId, organizationId: app.organizationId ?? null } : null;
    };
    return {
        endpointById: async (inboxId) => {
            await ready();
            const { rows } = await run('SELECT * FROM studio_app_wh_inbox WHERE inbox_id = $1', [inboxId]);
            const r = rows[0];
            return r ? { inboxId: String(r.inbox_id), appId: String(r.app_id), sourceId: String(r.source_id), secretHash: String(r.secret_hash) } : null;
        },
        saveEndpoint: async (appId, sourceId, newId, secretHash) => {
            await ready();
            const { rows } = await run(
                `INSERT INTO studio_app_wh_inbox (inbox_id, app_id, source_id, secret_hash) VALUES ($1, $2, $3, $4)
                 ON CONFLICT (app_id, source_id) DO UPDATE SET secret_hash = EXCLUDED.secret_hash, rotated_at = NOW() RETURNING inbox_id, rotated_at`,
                [newId, appId, sourceId, secretHash],
            );
            return { inboxId: String(rows[0].inbox_id), rotated: rows[0].rotated_at != null };
        },
        getApp,
        getModel: async (app) => (await store().getDataModel(app.id, app.userId))?.model ?? null,
        sourceBlock: async (appId, sourceId, ownerId) => sourceBlock((await (nodeRequire('./sourceState.mts') as typeof import('./sourceState.mts')).sourceStates().statesOf(appId)).get(sourceId), ownerId),
        refusal: async (app) => {
            const avail = await (nodeRequire('./warehouseSwitch.mts') as typeof import('./warehouseSwitch.mts')).warehouseAvailability(app.organizationId);
            if (!avail.ok) return avail.code;
            const r = readers();
            const owner = await r.getUser(app.userId);
            if (!owner || !r.isActiveAccount(owner)) return 'owner_inactive';
            if (!(await r.hasAppStudio({ userId: app.userId, orgId: app.organizationId || null }))) return 'capability_off';
            return ((await (nodeRequire('../../core/dataEngine/studioPgMigrationIo.mts') as { readEngineState: (id: string) => Promise<{ engine?: string } | null> }).readEngineState(app.id))?.engine ?? null) === 'pg' ? null : 'engine_pg_required';
        },
        transaction: (app, fn) => (nodeRequire('../../stores/studioAppDbStore') as { transaction: <T>(o: string, a: string, opts: { kind: string }, f: (run: TxRun) => Promise<T>) => Promise<T> }).transaction(app.userId, app.id, { kind: 'load' }, fn),
        enqueue: (job) => (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue()
            .enqueue({ appId: job.appId, orgId: job.orgId, tableId: job.tableId, kind: 'load', lane: 'write', sourceId: job.sourceId, trigger: 'push' }),
        take: async (key, max) => {
            if (!max) return { ok: true };
            let limiter = limiters.get(max);
            if (!limiter) {
                const { perUserRateLimit } = nodeRequire('../../utils/perUserRateLimit.js') as { perUserRateLimit: (o: Obj) => { take: (key: string) => Promise<{ ok: true } | { ok: false; retryAfterSecs: number }> } };
                limiter = perUserRateLimit({ windowMs: 60_000, max, name: 'studio-wh-inbox' });
                limiters.set(max, limiter);
            }
            return limiter.take(key);
        },
        audit: (action, app, actor, details) => (nodeRequire('./audit.mts') as typeof import('./audit.mts')).auditWarehouse(action as never, { type: 'studio_app', id: app.id, orgId: app.organizationId }, actor ?? 'system', details),
    };
}

/**
 * The owner makes the inbox of a push source, or makes a new secret for it (the old one stops
 * working at once). Answers the address and the secret, which is shown this once. Audited.
 */
export async function issueInbox(app: { id: string; userId: string; organizationId: string | null }, sourceId: string, deps: InboxDeps = realInboxDeps()): Promise<{ path: string; secret: string } | { problem: 'source_not_found' }> {
    const model = await deps.getModel(app);
    const source = loadSources(model).find((c) => c.id === sourceId && c.kind === 'push');
    if (!source) return { problem: 'source_not_found' };
    const secret = newSecret();
    const saved = await deps.saveEndpoint(app.id, sourceId, newInboxId(), sha256(secret).toString('hex'));
    await deps.audit('studio_wh_inbox_secret', app, app.userId, { sourceId, rotated: saved.rotated }).catch(() => undefined);
    return { path: `${INBOX_PATH}/${saved.inboxId}`, secret };
}

// ── A delivery ──────────────────────────────────────────────────────────────────────────────

export type Received =
    | { status: 202; accepted: number }
    | { status: 404 }
    | { status: 400; code: string; error: string }
    | { status: 429; code: string; error: string; retryAfterSecs: number };

/** A delivery refused: every answer but the 202. */
export type Refused = Exclude<Received, { status: 202 }>;

const NOT_FOUND: Refused = { status: 404 };

/** The lock of one source's inbox for the rest of a transaction (per app schema and source). */
const SOURCE_LOCK = 'SELECT pg_advisory_xact_lock(hashtext(current_schema()), hashtext(?))';

/** The raw table of a push source and its columns. */
function planOf(model: Obj | null, sourceId: string): { source: Obj; load: Obj; tableId: string; tableKey: string; fields: string[]; keyFields: string[] } | null {
    const source = loadSources(model).find((c) => c.id === sourceId && c.kind === 'push');
    const load = source && isObject(source.load) ? source.load : null;
    const tables = model && Array.isArray(model.tables) ? model.tables as unknown[] : [];
    const table = load ? tables.find((t): t is Obj => isObject(t) && t.id === load.target && isRawTable(t)) : null;
    if (!source || !load || !table || !Array.isArray(load.key)) return null;
    const fields = (Array.isArray(table.fields) ? table.fields as Obj[] : []).map((f) => String(f.key));
    return { source, load, tableId: String(table.id), tableKey: String(table.key), fields, keyFields: load.key.map(String) };
}

/** A delivery let in by `admitPush`: the address row, its app and the plan of its source. */
export type Admitted = { endpoint: Endpoint; app: { id: string; userId: string; organizationId: string | null }; plan: NonNullable<ReturnType<typeof planOf>> };

/**
 * The checks of a delivery that need no body, so the route reads and parses the body only after
 * them: address and secret fit (no: 404), the source may load now (no: 404), the budget (429).
 */
export async function admitPush(inboxId: string, secret: string, deps: InboxDeps = realInboxDeps()): Promise<{ admitted: Admitted } | Refused> {
    const endpoint = await deps.endpointById(inboxId);
    const fits = secretFits(secret, endpoint?.secretHash ?? null);
    if (!endpoint || !fits) return NOT_FOUND;
    const app = await deps.getApp(endpoint.appId);
    if (!app) return NOT_FOUND;
    if ((await deps.sourceBlock(app.id, endpoint.sourceId, app.userId)) !== null || (await deps.refusal(app)) !== null) return NOT_FOUND;
    const plan = planOf(await deps.getModel(app), endpoint.sourceId);
    if (!plan) return NOT_FOUND;
    const taken = await deps.take(`whinbox:${endpoint.inboxId}`, inboxLimits().rpm);
    if (!taken.ok) return { status: 429, code: 'rate_limited', error: 'This address takes no more deliveries this minute.', retryAfterSecs: taken.retryAfterSecs };
    return { admitted: { endpoint, app, plan } };
}

/**
 * One delivery to an address, with the secret it sent and the body it parsed (the route reads the
 * body up to STUDIO_WH_INBOX_BODY_MAX_BYTES, after `admitPush`). The order of the checks and what a
 * caller learns: those of `admitPush`, then the body (400), the room in the inbox (429), then the
 * events are stored and a load is queued (202).
 */
export async function receivePush(inboxId: string, secret: string, body: unknown, deps: InboxDeps = realInboxDeps()): Promise<Received> {
    const admitted = await admitPush(inboxId, secret, deps);
    return 'admitted' in admitted ? deliverPush(admitted.admitted, body, deps) : admitted;
}

/** The events of an admitted delivery: checked whole, stored when there is room, and one load queued. */
export async function deliverPush({ endpoint, app, plan }: Admitted, body: unknown, deps: InboxDeps = realInboxDeps()): Promise<Received> {
    const limits = inboxLimits();
    const read = eventsOf(body, limits.maxEvents);
    if ('problem' in read) return { status: 400, code: read.problem, error: read.message };
    const stored = storable(read.events, plan, limits.maxCell);
    if ('error' in stored) return { status: 400, code: 'invalid_event', error: stored.error };
    const full = await deps.transaction(app, async (run) => {
        await ensureHiddenTables(run);
        // One delivery of a source at a time, until its commit: its events take their numbers only
        // after the one before committed, so the events of a source become visible in the order of
        // their numbers and a reader that went past a number never misses an event below it.
        await run(SOURCE_LOCK, [`bf_inbox:${endpoint.sourceId}`]);
        if (limits.maxPending && (await waitingInApp(run)) + stored.rows.length > limits.maxPending) return true;
        await run(
            `INSERT INTO "_bf_inbox" (source_id, table_id, row_key, body_json)
             SELECT ?, ?, e.row_key, e.body_json FROM jsonb_to_recordset(?::jsonb) AS e(row_key text, body_json jsonb)`,
            [endpoint.sourceId, plan.tableId, JSON.stringify(stored.rows)],
        );
        await countStored(run, endpoint.sourceId, stored.rows.length);
        return false;
    });
    if (full) return { status: 429, code: 'inbox_full', error: 'Too many events are waiting to be applied. Send again in a moment.', retryAfterSecs: 30 };
    await deps.enqueue({ appId: app.id, orgId: app.organizationId, tableId: plan.tableId, sourceId: endpoint.sourceId });
    return { status: 202, accepted: stored.rows.length };
}

/** The events as stored: the allowed columns only, with the key and the version present and valid. Refused whole on one fault. */
function storable(events: Obj[], plan: NonNullable<ReturnType<typeof planOf>>, maxCell: number): { rows: Array<{ row_key: string; body_json: Obj }> } | { error: string } {
    const rule = versionKindOf(plan.load);
    const out: Array<{ row_key: string; body_json: Obj }> = [];
    for (const [i, event] of events.entries()) {
        const kept = keptOf(event, plan.fields, maxCell);
        const key = keyOfRow(kept, plan.keyFields);
        if (key === null) return { error: `Event ${i + 1} has no value for ${plan.keyFields.join(', ')}, which identify a row.` };
        if (rule) {
            const version = normalizedVersion(kept[rule.field], rule.kind);
            if (version === null) return { error: `Event ${i + 1} has no valid ${rule.field}, the version that says which copy of a row is newer.` };
            kept[rule.field] = version;
        }
        out.push({ row_key: key, body_json: kept });
    }
    return { rows: out };
}

// ── Applying the inbox: the reader of a push source ─────────────────────────────────────────

/**
 * The numbers of the events each push source's current run has read, so the run that applied them
 * drops exactly those: never an event that became visible after the read, whatever its number.
 */
const readSeqs = new Map<string, number[]>();
/** Events dropped per statement after a run. */
const DROP_CHUNK = 5000;

/**
 * The reader of a push source: the events in the order they came, page by page (the page token is
 * the number of the last event read). Rows hold the columns the delivery kept.
 */
export function inboxReader(connector: Obj, app: LoadApp, _load: Obj, deps: InboxDeps = realInboxDeps()): SourceReader {
    const limit = inboxLimits().pageRows;
    return async (page) => {
        const after = page && /^\d{1,18}$/.test(page) ? Number(page) : 0;
        const { rows } = await deps.transaction(app, (run) => run(
            'SELECT seq, body_json FROM "_bf_inbox" WHERE source_id = ? AND seq > ? ORDER BY seq LIMIT ?',
            [String(connector.id), after, limit + 1],
        ));
        const more = rows.length > limit;
        const kept = more ? rows.slice(0, limit) : rows;
        const last = kept.length ? Number(kept[kept.length - 1].seq) : after;
        const key = `${app.id}:${String(connector.id)}`;
        // A run starts at the first page: what an earlier, unfinished run read is not this run's.
        const seen = page ? readSeqs.get(key) ?? [] : [];
        for (const r of kept) seen.push(Number(r.seq));
        readSeqs.set(key, seen);
        return { rows: kept.map((r) => (isObject(r.body_json) ? r.body_json : {})), next: more ? String(last) : null };
    };
}

/** After a run of a push source: drop the events it applied, and queue the next load when more came meanwhile. */
export async function applied(event: LoadFinished, deps: InboxDeps = realInboxDeps()): Promise<void> {
    const key = `${event.appId}:${event.sourceId}`;
    const seqs = readSeqs.get(key) ?? [];
    readSeqs.delete(key);
    const app = { id: event.appId, userId: event.ownerId };
    const pending = await deps.transaction(app, async (run) => {
        if (!event.truncated) {
            for (let i = 0; i < seqs.length; i += DROP_CHUNK) {
                await dropInboxRows(run, 'source_id = ? AND seq IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint)', [event.sourceId, seqs.slice(i, i + DROP_CHUNK)]);
            }
        }
        const { rows } = await run('SELECT 1 FROM "_bf_inbox" WHERE source_id = ? LIMIT 1', [event.sourceId]).catch(() => ({ rows: [] as Obj[] }));
        return rows.length > 0;
    }).catch(() => false);
    if (pending) await deps.enqueue({ appId: event.appId, orgId: event.orgId, tableId: event.tableId, sourceId: event.sourceId });
}

/** The number of events waiting for a source (for the Sources tab), or null when the table is not there yet. */
export async function pendingEvents(app: { id: string; userId: string }, sourceId: string, deps: InboxDeps = realInboxDeps()): Promise<number | null> {
    try {
        return await deps.transaction(app, async (run) => Number((await run('SELECT COUNT(*)::int AS n FROM "_bf_inbox" WHERE source_id = ?', [sourceId])).rows[0]?.n) || 0);
    } catch (e) {
        // No `_bf_inbox` yet: nothing was ever pushed.
        return (e as { code?: unknown })?.code === '42P01' ? 0 : null;
    }
}

/**
 * For each push source of an app: the age in seconds of its oldest waiting event, 0 when none waits
 * (freshness.mts sourceLagNow). One transaction for all the push sources of the app; null when the
 * inbox could not be read.
 */
export async function waitingAges(app: { id: string; userId: string }, sourceIds: readonly string[], deps: Pick<InboxDeps, 'transaction'> = realInboxDeps()): Promise<Map<string, number> | null> {
    if (!sourceIds.length) return new Map();
    try {
        const found = await deps.transaction(app, (run) => oldestWaitingIn(run, sourceIds));
        return new Map(sourceIds.map((id) => [id, found.get(id) ?? 0]));
    } catch (e) {
        // No `_bf_inbox` yet: nothing was ever pushed, so nothing waits.
        return (e as { code?: unknown })?.code === '42P01' ? new Map(sourceIds.map((id) => [id, 0])) : null;
    }
}

/** Register the cleanup after a load (nearLive.mts). Only a push source's load touches the inbox. */
export function registerInboxListener(): void {
    onLoadFinished('inbox', async (event) => {
        const model = await realInboxDeps().getModel({ id: event.appId, userId: event.ownerId });
        if (!planOf(model, event.sourceId)) return;
        await applied(event);
    });
}
