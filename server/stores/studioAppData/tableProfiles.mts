/**
 * stores/studioAppData/tableProfiles.mts: the cached column profile of each app table
 * (studio_app_table_profiles, DDL in ./tableProfilesSchema.mts), what an AI table lookup
 * describes a table with (appStudio/tableProfiles.mts decides when one is fresh).
 *
 * A profile is computed as the app's owner over every row, so it is only ever handed to a
 * reader who sees every row, and only the columns that reader may use
 * (core/dataEngine/tableLookupProfile.profileFor).
 */

import { createRequire } from 'node:module';

import type { Queryable } from './actionRuns.mts';
import type { TableProfile } from '../../core/dataEngine/tableLookupShape.mts';

const nodeRequire = createRequire(import.meta.url);

export { TABLE_PROFILES_DDL } from './tableProfilesSchema.mts';

export type StoredProfile = { profile: TableProfile; dataVersion: number; modelSig: string; computedAt: string | null };

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' && v ? v : null));

function parsed(v: unknown): TableProfile | null {
    if (v && typeof v === 'object') return v as TableProfile;
    if (typeof v !== 'string') return null;
    try { return JSON.parse(v) as TableProfile; } catch { return null; }
}

export function makeTableProfileStore(db: Queryable, { ready = async () => {} }: { ready?: () => Promise<unknown> } = {}) {
    /** The stored profile of a table, or null. */
    async function get(appId: string, tableId: string): Promise<StoredProfile | null> {
        await ready();
        const { rows } = await db.query(
            'SELECT profile, data_version, model_sig, computed_at FROM studio_app_table_profiles WHERE app_id = $1 AND table_id = $2',
            [appId, tableId],
        );
        const r = rows[0];
        const profile = r ? parsed(r.profile) : null;
        if (!r || !profile) return null;
        return { profile, dataVersion: Math.max(0, Math.floor(Number(r.data_version)) || 0), modelSig: String(r.model_sig || ''), computedAt: iso(r.computed_at) };
    }

    /** Keep a table's profile (one row per table: a newer one replaces it). */
    async function put(appId: string, tableId: string, value: { profile: TableProfile; dataVersion: number; modelSig: string }): Promise<void> {
        await ready();
        await db.query(
            `INSERT INTO studio_app_table_profiles (app_id, table_id, data_version, model_sig, profile, computed_at)
             VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
             ON CONFLICT (app_id, table_id) DO UPDATE SET data_version = EXCLUDED.data_version, model_sig = EXCLUDED.model_sig,
                 profile = EXCLUDED.profile, computed_at = EXCLUDED.computed_at`,
            [appId, tableId, Math.max(0, Math.floor(value.dataVersion) || 0), value.modelSig, JSON.stringify(value.profile)],
        );
    }

    return { get, put };
}

export type TableProfileStore = ReturnType<typeof makeTableProfileStore>;

let singleton: TableProfileStore | null = null;

/** The store over the app's database, created on first use (awaits the data store's init). */
export function tableProfileStore(): TableProfileStore {
    if (!singleton) {
        const dbMod = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        singleton = makeTableProfileStore(
            { query: (sql, params) => dbMod.run(sql, params) },
            { ready: () => (nodeRequire('./schema') as { initDB: () => Promise<unknown> }).initDB() },
        );
    }
    return singleton;
}
