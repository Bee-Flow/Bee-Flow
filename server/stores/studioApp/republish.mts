/**
 * stores/studioApp/republish.mts: make an older publication the live version again.
 *
 * One transaction moves the published pointer back: `published_definition`, `published_version`
 * and `published_snapshot_id` become those of the chosen snapshot of the published lane, and
 * `published_at` is stamped (the watch after a go-live starts from it). The working definition
 * (the draft) is not touched, nor is the audience: an app that is not published is refused, a
 * publication decides who sees it. The snapshot keeps whatever its definition pins (a code build
 * pin goes along with it). The managed-write guard refuses an app of a Solution stage, whose
 * published copy belongs to its deploy.
 *
 * Answers the app row as it is now, with the snapshot and what was live before; null when the app
 * or the snapshot is not the owner's; `{ refused: 'not_published' }` on an app nobody can reach;
 * `{ refused: 'unversioned' }` for a publication that carries no version number (one written before
 * publications recorded it, other than the newest, which the lane migration stamps).
 * The caller (appStudio/goLive/rollback.mts) arms the triggers, writes the audit and starts the
 * smoke tests and the watch after the commit.
 */

import { createRequire } from 'node:module';
import { readLockedRuntime, type LockedRuntime } from './releaseRead.mts';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type Client = { query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }> };

export type RepublishIo = {
    db: { withTransaction<T>(fn: (client: Client) => Promise<T>): Promise<T> };
    ready: () => Promise<unknown>;
    managedParts?: unknown;
};

export type RepublishedSnapshot = {
    id: string; definition: Record<string, unknown>; dataModel: Record<string, unknown> | null;
    publishedVersion: number | null; reportId: string | null; createdAt: string | null;
};

export type RecoveryReason = 'release_changed' | 'code_disabled' | 'incompatible_build';
export type RecoveryGuard = {
    keys: string[];
    verify: (current: LockedRuntime, snapshot: RepublishedSnapshot) => Promise<RecoveryReason | null>;
};
export type RepublishOptions = { managedWrite?: unknown; guard?: RecoveryGuard };
export type RepublishResult =
    | { ok: true; app: Record<string, unknown>; snapshot: RepublishedSnapshot; before: { publishedVersion: number | null; publishedAt: string | null; snapshotId: string | null } }
    | { refused: 'not_published' | 'unversioned' | RecoveryReason }
    | null;

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const intOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : (Number.isInteger(Number(v)) ? Number(v) : null));
const objOf = (v: unknown): Record<string, unknown> | null => {
    const parsed = typeof v === 'string' ? JSON.parse(v) : v;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
};

function snapshotOf(r: Row): RepublishedSnapshot {
    return {
        id: String(r.id), definition: objOf(r.definition) ?? {}, dataModel: objOf(r.data_model),
        publishedVersion: intOrNull(r.published_version), reportId: typeof r.report_id === 'string' ? r.report_id : null,
        createdAt: iso(r.created_at),
    };
}

/** The snapshot of the published lane, of this app; null for a checkpoint or another app's row. */
async function readSnapshot(client: Client, appId: string, versionId: string): Promise<RepublishedSnapshot | null> {
    const { rows } = await client.query(
        `SELECT id, definition, data_model, published_version, report_id, created_at FROM studio_app_versions
          WHERE id = $1 AND app_id = $2 AND lane = 'published' FOR SHARE`,
        [versionId, appId],
    );
    return rows[0] ? snapshotOf(rows[0]) : null;
}

export async function republishVersion(io: RepublishIo, appId: string, versionId: string, ownerId: string, { managedWrite = null, guard }: RepublishOptions = {}): Promise<RepublishResult> {
    await io.ready();
    const { rollback } = nodeRequire('../../utils/txRollback') as { rollback: <T>(v: T) => T };
    const { guardOf } = nodeRequire('./shared') as { guardOf: (io: RepublishIo) => { assertManagedWrite(a: Record<string, unknown>): Promise<void> } };
    const { mapAppRow } = nodeRequire('./rowMappers') as { mapAppRow: (r: Row) => Record<string, unknown> };
    const { readThemePrimary } = nodeRequire('./publish') as { readThemePrimary: (d: unknown) => string | null };
    return io.db.withTransaction(async (client): Promise<RepublishResult> => {
        const cur = await client.query(
            `SELECT project_id, is_published, published_version, published_at, published_snapshot_id FROM studio_apps
              WHERE id = $1 AND user_id = $2 FOR UPDATE`,
            [appId, ownerId],
        );
        if (!cur.rows[0]) return rollback(null);
        const snapshot = await readSnapshot(client, appId, versionId);
        if (!snapshot) return rollback(null);
        await guardOf(io).assertManagedWrite({
            kind: 'app', projectId: cur.rows[0].project_id ?? null, changedKeys: ['publishedDefinition', 'publishedVersion'], managedWrite, client,
        });
        const was = cur.rows[0];
        if (!(was.is_published === true || was.is_published === 't')) return rollback({ refused: 'not_published' as const });
        // A publication from before versions were recorded on it would leave the live version unknown.
        if (snapshot.publishedVersion === null) return rollback({ refused: 'unversioned' as const });
        if (guard) {
            const current = await readLockedRuntime(client, appId, ownerId, guard.keys);
            const refused = await guard.verify(current, snapshot);
            if (refused) return rollback({ refused });
        }
        const payload = JSON.stringify(snapshot.definition);
        const upd = await client.query(
            `UPDATE studio_apps SET published_definition = $1::jsonb, published_version = $2, published_snapshot_id = $3,
                    accent_color = COALESCE($4, accent_color), published_at = NOW(), updated_at = NOW()
              WHERE id = $5 AND user_id = $6 RETURNING *`,
            [payload, snapshot.publishedVersion, snapshot.id, readThemePrimary(payload), appId, ownerId],
        );
        return {
            ok: true, app: mapAppRow(upd.rows[0]), snapshot,
            before: { publishedVersion: intOrNull(was.published_version), publishedAt: iso(was.published_at), snapshotId: typeof was.published_snapshot_id === 'string' ? was.published_snapshot_id : null },
        };
    });
}
