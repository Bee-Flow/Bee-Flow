/**
 * How long the Privacy Shield takes, per organisation: one row per check (a member's message before the AI sees it,
 * the results of a tool round), with nothing but the kind, the milliseconds and the moment. No person, no
 * conversation, no text: the rows answer "is it the privacy check or the AI that makes answers slow?" for an
 * administrator, and nothing else.
 *
 *   privacy_check_timings  organization_id, kind ('message' | 'tool_results'), duration_ms, created_at
 *
 * The summary sets the checks next to how long the AI's own answers took (ai_usage_log.duration_ms of the
 * organisation's model calls in the same period). Rows older than the retention (core/feedback/retention.mts) go.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
export interface TimingDb {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    run: (sql: string, params?: unknown[]) => Promise<unknown>;
}

export const PRIVACY_CHECK_KINDS = ['message', 'tool_results'] as const;
export type PrivacyCheckKind = typeof PRIVACY_CHECK_KINDS[number];

export const PRIVACY_TIMING_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS privacy_check_timings (
        id BIGSERIAL PRIMARY KEY,
        organization_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE INDEX IF NOT EXISTS idx_privacy_check_timings_org ON privacy_check_timings (organization_id, created_at)',
]);

export interface TimingFigure {
    count: number;
    medianMs: number | null;
    p90Ms: number | null;
}

export interface TimingSummary {
    days: number;
    message: TimingFigure;
    toolResults: TimingFigure;
    answer: TimingFigure;
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Math.round(Number(v)));

function figure(r: Row | undefined): TimingFigure {
    return { count: Number(r?.n ?? 0), medianMs: num(r?.median_ms), p90Ms: num(r?.p90_ms) };
}

const PERCENTILES = `COUNT(*) AS n,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS median_ms,
    percentile_cont(0.9) WITHIN GROUP (ORDER BY duration_ms) AS p90_ms`;

export function makePrivacyTimingStore({ db = nodeRequire('../db.js') as TimingDb, ready = async () => {} }: { db?: TimingDb; ready?: () => Promise<unknown> } = {}) {
    return {
        async record(orgId: string, kind: PrivacyCheckKind, ms: number): Promise<void> {
            await ready();
            await db.run(
                'INSERT INTO privacy_check_timings (organization_id, kind, duration_ms) VALUES ($1, $2, $3)',
                [orgId, kind, Math.max(0, Math.round(ms))],
            );
        },

        /** The medians of the last `days` days for one organisation. */
        async summary(orgId: string, days = 7): Promise<TimingSummary> {
            await ready();
            const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
            const checks = await db.getAll(
                `SELECT kind, ${PERCENTILES} FROM privacy_check_timings
                 WHERE organization_id = $1 AND created_at >= $2 GROUP BY kind`,
                [orgId, since],
            );
            const answers = await db.getAll(
                `SELECT ${PERCENTILES} FROM ai_usage_log
                 WHERE organization_id = $1 AND timestamp >= $2 AND tool_name IS NULL AND duration_ms > 0`,
                [orgId, since],
            );
            return {
                days,
                message: figure(checks.find((r) => r.kind === 'message')),
                toolResults: figure(checks.find((r) => r.kind === 'tool_results')),
                answer: figure(answers[0]),
            };
        },

        /** Remove rows made before `cutoff`. */
        async pruneBefore(cutoff: Date): Promise<void> {
            await ready();
            await db.run('DELETE FROM privacy_check_timings WHERE created_at < $1', [cutoff.toISOString()]);
        },
    };
}

export type PrivacyTimingStore = ReturnType<typeof makePrivacyTimingStore>;
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };

/** The schema init (ledgered, memoised); storeModules.js starts it at boot. */
export const initDB: () => Promise<void> = (nodeRequire('./lib/storeInit.js') as StoreInit).makeStoreInit('PrivacyTimingStore', async () => {
    const db = nodeRequire('../db.js') as { exec: (sql: string) => Promise<unknown> };
    for (const sql of PRIVACY_TIMING_DDL) await db.exec(sql);
});

let defaultStore: PrivacyTimingStore | null = null;

/** The store on the server's pool. */
export function privacyTimings(): PrivacyTimingStore {
    if (!defaultStore) defaultStore = makePrivacyTimingStore({ ready: initDB });
    return defaultStore;
}
