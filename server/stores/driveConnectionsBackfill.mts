/**
 * The encryption backfill's runner for connected drive folders (surface `driveConnections`, run by
 * stores/encryptionBackfill.js whenever the organisation has encryption on, in the same "Encrypt existing data" step as
 * the organisation's other rows).
 *
 * A row written while the organisation had no encryption holds its label and Nextcloud path as written and a `p:`
 * lookup key. This seals both under the owner's key, exactly as stores/driveConnections.mts writes them now, and turns
 * the lookup key into the keyed hash, so the one-row-per-folder rule still finds the folder. Compare-and-set on all
 * three columns: a row changed in between is skipped for the next run. Zero knowledge: the owner's key exists only
 * in their session, so such a row counts as noKey (it is sealed the next time it is written in a session).
 */

import { createRequire } from 'node:module';
import { isPlainLookupKey, lookupKey, realContentCrypto, sealFields, type ContentCrypto } from './driveConnectionCrypto.mts';

const nodeRequire = createRequire(import.meta.url);
const { isEnvelope } = nodeRequire('./lib/fieldEnvelope.js') as { isEnvelope: (v: unknown) => boolean };
const { paged, commit } = nodeRequire('./encryptionBackfillEnv.js') as {
    paged: (env: unknown, fetchPage: (cursor: string, batch: number) => Promise<Row[]>, handle: (row: Row) => Promise<void>) => Promise<boolean>;
    commit: (env: unknown, sql: string, params: unknown[]) => Promise<void>;
};

type Row = Record<string, unknown> & { id: string };

export interface DriveBackfillEnv {
    orgId: string;
    stats: { encrypted: number; skipped: number; noKey: number; failed: number };
    deps: { getAll: (sql: string, params?: unknown[]) => Promise<Row[]>; contentCrypto?: ContentCrypto };
}

function plainOf(value: unknown): string | undefined {
    return typeof value === 'string' && !isEnvelope(value) ? value : undefined;
}

/** What a row still holds in clear: the label, the path, and whether its lookup key is the plain form. */
function pending(row: Row): { label?: string; path?: string; plainKey: boolean } | null {
    const label = plainOf(row.label);
    const path = row.target_path == null ? undefined : plainOf(row.target_path);
    const plainKey = isPlainLookupKey(row.target_key);
    return label === undefined && path === undefined && !plainKey ? null : { label, path, plainKey };
}

/** Never write back plaintext under the name of a sealed row. */
function assertSealed(sealed: { label?: string; path?: string | null }, key: string): void {
    const plainLabel = sealed.label !== undefined && !isEnvelope(sealed.label);
    const plainPath = sealed.path != null && !isEnvelope(sealed.path);
    if (plainLabel || plainPath || isPlainLookupKey(key)) throw new Error('sealing produced a non-envelope value (no usable key)');
}

async function sealRow(env: DriveBackfillEnv, crypto: ContentCrypto, row: Row): Promise<void> {
    const todo = pending(row);
    if (!todo) { env.stats.skipped++; return; }
    const owner = { id: row.id, userId: String(row.user_id), organizationId: String(row.organization_id) };
    let sealed: { label?: string; path?: string | null };
    let key = String(row.target_key);
    try {
        sealed = await sealFields(crypto, owner, { label: todo.label, ...(todo.path !== undefined ? { path: todo.path } : {}) });
        const path = todo.path ?? (todo.plainKey ? key.slice(2) : undefined);
        if (todo.plainKey && path !== undefined) key = await lookupKey(crypto, owner, String(row.provider), { path });
    } catch (err) {
        if ((err as { status?: number }).status === 423) { env.stats.noKey++; return; }
        throw err;
    }
    assertSealed(sealed, key);
    await commit(env,
        `UPDATE drive_connections SET label = $1, target_path = $2, target_key = $3
          WHERE id = $4 AND label IS NOT DISTINCT FROM $5 AND target_path IS NOT DISTINCT FROM $6 AND target_key IS NOT DISTINCT FROM $7`,
        [sealed.label ?? row.label, sealed.path !== undefined ? sealed.path : row.target_path, key, row.id, row.label, row.target_path, row.target_key]);
}

/** Seal the organisation's connected folders written before encryption was switched on. */
export async function backfillDriveConnections(env: DriveBackfillEnv): Promise<void> {
    const crypto = env.deps.contentCrypto || realContentCrypto();
    await paged(env, (cursor, batch) => env.deps.getAll(`
        SELECT id, user_id, organization_id, provider, label, target_path, target_key FROM drive_connections
         WHERE id > $1 AND organization_id = $2
         ORDER BY id ASC LIMIT $3
    `, [cursor, env.orgId, batch]), (row) => sealRow(env, crypto, row));
}
