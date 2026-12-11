/**
 * stores/studioApp/waitingPublications.mts: the publication that waits for its check, one row per app
 * in studio_app_golive_waiting (DDL in ./waitingPublicationSchema.mts), shared by every server
 * process: the one that runs the check writes how it ended, any other one reads it.
 *
 *   put       a publication was told to wait: it replaces the app's row under a new ticket
 *   take      a process takes the waiting publication to publish it again, once (null when it was
 *             taken already or has ended)
 *   settle    how the publication of `ticket` ended; false when a newer one replaced it or it ended.
 *             The request goes with the end: nothing publishes it any more.
 *   read      the app's row as it stands
 *   purge     the ended rows of every app that ended before a time (kept that long, then gone), and
 *             first ends the waiting rows quiet since before `stale.quietBefore` (their check stopped
 *             and nobody looked), so no row waits for good with the request of who asked
 *
 * Times come from the caller (its clock), so the end and the time it is kept read the same in every
 * process the caller's tests drive. Every query is keyed by the app id the caller has ALREADY
 * authorised. Plain TypeScript that takes its database as `db` and its init as `ready`;
 * waitingPublicationStore() wires the server's own.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export { WAITING_PUBLICATION_DDL } from './waitingPublicationSchema.mts';

export type WaitingRowState = 'waiting' | 'published' | 'refused';

/** A sentence as a key with its values (appStudio/goLive/say.mts). */
export type RowMsg = { key: string; values?: Record<string, unknown> };

export type WaitingRow = {
    appId: string; ticket: string; createdBy: string | null; request: Record<string, unknown> | null;
    state: WaitingRowState; msg: RowMsg | null; publishedVersion: number | null;
    since: string; takenAt: string | null; endedAt: string | null; updatedAt: string;
};

export type Taken = { ticket: string; createdBy: string | null; request: Record<string, unknown> | null };

const STATES: readonly WaitingRowState[] = ['waiting', 'published', 'refused'];

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' && v ? new Date(v).toISOString() : null));
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const objOf = (v: unknown): Record<string, unknown> | null => {
    const parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
};
const msgOf = (v: unknown): RowMsg | null => {
    const o = objOf(v);
    return o && typeof o.key === 'string' ? o as RowMsg : null;
};

function toRow(r: Record<string, unknown>): WaitingRow {
    const state = STATES.includes(r.state as WaitingRowState) ? r.state as WaitingRowState : 'refused';
    return {
        appId: String(r.app_id), ticket: String(r.ticket), createdBy: text(r.created_by), request: objOf(r.request),
        state, msg: msgOf(r.msg), publishedVersion: r.published_version === null || r.published_version === undefined ? null : Number(r.published_version),
        since: iso(r.since) ?? '', takenAt: iso(r.taken_at), endedAt: iso(r.ended_at), updatedAt: iso(r.updated_at) ?? '',
    };
}

type Io = { db: Queryable; ready: () => Promise<unknown> };

/** How a publication ended: published, or refused with the sentence why, at a time. */
export type RowEnd = { state: Exclude<WaitingRowState, 'waiting'>; msg: RowMsg; publishedVersion?: number | null; at: string };

async function put(io: Io, appId: string, w: { ticket: string; createdBy: string | null; request: Record<string, unknown> | null; at: string }): Promise<void> {
    await io.ready();
    await io.db.query(
        `INSERT INTO studio_app_golive_waiting (app_id, ticket, created_by, request, state, msg, published_version, since, taken_at, ended_at, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, 'waiting', NULL, NULL, $5::timestamptz, NULL, NULL, $5::timestamptz)
         ON CONFLICT (app_id) DO UPDATE SET ticket = EXCLUDED.ticket, created_by = EXCLUDED.created_by, request = EXCLUDED.request,
                state = 'waiting', msg = NULL, published_version = NULL, since = EXCLUDED.since, taken_at = NULL, ended_at = NULL, updated_at = EXCLUDED.updated_at`,
        [appId, w.ticket, w.createdBy, w.request ? JSON.stringify(w.request) : null, w.at],
    );
}

async function take(io: Io, appId: string, at: string): Promise<Taken | null> {
    await io.ready();
    const { rows } = await io.db.query(
        `UPDATE studio_app_golive_waiting SET taken_at = $2::timestamptz, updated_at = $2::timestamptz
          WHERE app_id = $1 AND state = 'waiting' AND taken_at IS NULL
          RETURNING ticket, created_by, request`,
        [appId, at],
    );
    return rows[0] ? { ticket: String(rows[0].ticket), createdBy: text(rows[0].created_by), request: objOf(rows[0].request) } : null;
}

async function settle(io: Io, appId: string, ticket: string, end: RowEnd): Promise<boolean> {
    await io.ready();
    const r = await io.db.query(
        `UPDATE studio_app_golive_waiting SET state = $3, msg = $4::jsonb, published_version = $5, ended_at = $6::timestamptz, updated_at = $6::timestamptz, request = NULL
          WHERE app_id = $1 AND ticket = $2 AND state = 'waiting'`,
        [appId, ticket, end.state, JSON.stringify(end.msg), end.publishedVersion ?? null, end.at],
    );
    return (r.rowCount ?? 0) > 0;
}

async function read(io: Io, appId: string): Promise<WaitingRow | null> {
    await io.ready();
    const { rows } = await io.db.query(`SELECT * FROM studio_app_golive_waiting WHERE app_id = $1`, [appId]);
    return rows[0] ? toRow(rows[0]) : null;
}

async function purge(io: Io, before: string, stale?: { quietBefore: string; end: RowEnd }): Promise<number> {
    await io.ready();
    if (stale) {
        await io.db.query(
            `UPDATE studio_app_golive_waiting SET state = $2, msg = $3::jsonb, ended_at = $4::timestamptz, updated_at = $4::timestamptz, request = NULL
              WHERE state = 'waiting' AND updated_at < $1::timestamptz`,
            [stale.quietBefore, stale.end.state, JSON.stringify(stale.end.msg), stale.end.at],
        );
    }
    const r = await io.db.query(`DELETE FROM studio_app_golive_waiting WHERE ended_at IS NOT NULL AND ended_at < $1::timestamptz`, [before]);
    return r.rowCount ?? 0;
}

type DropIo<F> = F extends (io: Io, ...rest: infer R) => unknown ? R : never;

export function makeWaitingPublicationStore(db: Queryable, opts: { ready?: () => Promise<unknown> } = {}) {
    const io: Io = { db, ready: opts.ready ?? (async () => {}) };
    return {
        put: (...a: DropIo<typeof put>) => put(io, ...a),
        take: (...a: DropIo<typeof take>) => take(io, ...a),
        settle: (...a: DropIo<typeof settle>) => settle(io, ...a),
        read: (...a: DropIo<typeof read>) => read(io, ...a),
        purge: (...a: DropIo<typeof purge>) => purge(io, ...a),
    };
}

export type WaitingPublicationStore = ReturnType<typeof makeWaitingPublicationStore>;

let singleton: WaitingPublicationStore | null = null;

/** The store on the server's database. */
export function waitingPublicationStore(): WaitingPublicationStore {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        singleton = makeWaitingPublicationStore(
            { query: (sql, params) => dbMod.run(sql, params) },
            { ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB() },
        );
    }
    return singleton;
}
