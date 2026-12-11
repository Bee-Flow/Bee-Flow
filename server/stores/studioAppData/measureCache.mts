/**
 * stores/studioAppData/measureCache.mts: cached answers of measure queries
 * (studio_app_measure_cache, DDL in ./measureCacheSchema.mts). appStudio/measureRead.mts decides
 * the keys; this store keeps the rows and their size.
 *
 * A hit needs the same app, query and viewer scope, the same data versions, and an age within
 * the time the caller allows. Each app keeps at most `maxBytes` of answers: a write that goes over
 * drops the oldest answers of that app, and an answer larger than the whole budget is not kept.
 * `forgetApp` drops every answer of an app (erasing an app's data). Expired answers go on the
 * next write of their app; the window scan of the budget runs only when the app is over it.
 */

import { createRequire } from 'node:module';

import type { Queryable } from './actionRuns.mts';
import { MEASURE_CACHE_DDL } from './measureCacheSchema.mts';

const nodeRequire = createRequire(import.meta.url);

export { MEASURE_CACHE_DDL } from './measureCacheSchema.mts';

export type CacheKey = { appId: string; queryHash: string; viewerScopeKey: string };
export type CachedAnswer = { result: Record<string, unknown>; computedAt: string | null };

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' && v ? v : null));

function parsed(v: unknown): Record<string, unknown> | null {
    if (v && typeof v === 'object') return v as Record<string, unknown>;
    if (typeof v !== 'string') return null;
    try { return JSON.parse(v) as Record<string, unknown>; } catch { return null; }
}

export function makeMeasureCacheStore(db: Queryable, { ready = async () => {} }: { ready?: () => Promise<unknown> } = {}) {
    /** The answer kept for `key` at `versionKey`, no older than `maxAgeSeconds` (Infinity: any age), or null. */
    async function get(key: CacheKey, versionKey: string, maxAgeSeconds: number): Promise<CachedAnswer | null> {
        await ready();
        const age = Number.isFinite(maxAgeSeconds) ? Math.max(0, Math.floor(maxAgeSeconds)) : null;
        const { rows } = await db.query(
            `SELECT result, computed_at FROM studio_app_measure_cache
             WHERE app_id = $1 AND query_hash = $2 AND viewer_scope_key = $3 AND version_key = $4
               AND ($5::integer IS NULL OR computed_at > NOW() - make_interval(secs => $5::integer))`,
            [key.appId, key.queryHash, key.viewerScopeKey, versionKey, age],
        );
        const r = rows[0];
        const result = r ? parsed(r.result) : null;
        return r && result ? { result, computedAt: iso(r.computed_at) } : null;
    }

    /**
     * Keep an answer (one per key: a newer one replaces it). The app's answers older than
     * `maxAgeSeconds` go (no read would take them); only when the rest is over `maxBytes` do the
     * oldest go too (Infinity: no budget, no age limit). Returns false when the answer alone is
     * over the budget.
     */
    async function put(key: CacheKey, versionKey: string, result: Record<string, unknown>, limits: { maxBytes: number; maxAgeSeconds?: number }): Promise<boolean> {
        await ready();
        const { maxBytes } = limits;
        const json = JSON.stringify(result);
        const bytes = Buffer.byteLength(json, 'utf8');
        await dropExpired(key.appId, limits.maxAgeSeconds ?? Number.POSITIVE_INFINITY);
        if (Number.isFinite(maxBytes) && bytes > maxBytes) {
            // Not kept; the budget may have been lowered since the rest was, so it holds again.
            await trimIfOver(key.appId, maxBytes);
            return false;
        }
        const { rows } = await db.query(
            `INSERT INTO studio_app_measure_cache (app_id, query_hash, viewer_scope_key, version_key, result, bytes, computed_at)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, NOW())
             ON CONFLICT (app_id, query_hash, viewer_scope_key) DO UPDATE SET version_key = EXCLUDED.version_key,
                 result = EXCLUDED.result, bytes = EXCLUDED.bytes, computed_at = EXCLUDED.computed_at
             RETURNING computed_at`,
            [key.appId, key.queryHash, key.viewerScopeKey, versionKey, json, bytes],
        );
        if (Number.isFinite(maxBytes)) await trimIfOver(key.appId, maxBytes);
        return rows.length > 0;
    }

    /** Drop an app's answers older than `maxAgeSeconds` (on the index of app and age). */
    async function dropExpired(appId: string, maxAgeSeconds: number): Promise<void> {
        if (!Number.isFinite(maxAgeSeconds)) return;
        await db.query(
            'DELETE FROM studio_app_measure_cache WHERE app_id = $1 AND computed_at <= NOW() - make_interval(secs => $2::integer)',
            [appId, Math.max(0, Math.floor(maxAgeSeconds))],
        );
    }

    /** When an app keeps more than `maxBytes`: drop its oldest answers until the rest fit. */
    async function trimIfOver(appId: string, maxBytes: number): Promise<void> {
        if (await bytesOf(appId) <= maxBytes) return;
        await db.query(
            `DELETE FROM studio_app_measure_cache c USING (
                 SELECT query_hash, viewer_scope_key,
                        SUM(bytes) OVER (ORDER BY computed_at DESC, query_hash, viewer_scope_key) AS kept
                 FROM studio_app_measure_cache WHERE app_id = $1
             ) s
             WHERE c.app_id = $1 AND c.query_hash = s.query_hash AND c.viewer_scope_key = s.viewer_scope_key AND s.kept > $2`,
            [appId, Math.floor(maxBytes)],
        );
    }

    /** Every answer of an app gone. */
    async function forgetApp(appId: string): Promise<void> {
        await ready();
        await db.query('DELETE FROM studio_app_measure_cache WHERE app_id = $1', [appId]);
    }

    /** The bytes an app keeps. */
    async function bytesOf(appId: string): Promise<number> {
        await ready();
        const { rows } = await db.query('SELECT COALESCE(SUM(bytes), 0) AS total FROM studio_app_measure_cache WHERE app_id = $1', [appId]);
        return Number(rows[0] && rows[0].total) || 0;
    }

    return { get, put, forgetApp, bytesOf };
}

export type MeasureCacheStore = ReturnType<typeof makeMeasureCacheStore>;

type RealDb = { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>; exec: (sql: string) => Promise<unknown> };
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };
const realDb = (): RealDb => nodeRequire('../../db') as RealDb;

/**
 * The schema init (ledgered, memoised): storeModules.js starts it at boot, after the data store's
 * own tables (the answers refer to studio_apps); a read awaits the same memo.
 */
export const initDB: () => Promise<void> = (nodeRequire('../lib/storeInit.js') as StoreInit).makeStoreInit('StudioAppMeasureCache', async () => {
    await (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB();
    const db = realDb();
    for (const sql of MEASURE_CACHE_DDL) await db.exec(sql);
});

let singleton: MeasureCacheStore | null = null;

/** The store over the core database. */
export function measureCacheStore(): MeasureCacheStore {
    if (!singleton) singleton = makeMeasureCacheStore({ query: (sql, params) => realDb().run(sql, params) }, { ready: initDB });
    return singleton;
}
