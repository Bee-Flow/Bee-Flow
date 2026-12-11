/**
 * stores/studioApp/partRevisions.mts: one revision per part of an app (studio_app_part_revisions,
 * DDL in ./platformSchema.mts): a screen, an action, the screen order and the rest of the
 * definition (appStudio/definitionParts.mts), and each object of the data model
 * (appStudio/dataModelParts.mts, prefixed `model:`).
 *
 * The revisions follow the content, whoever wrote it: `reconcile` compares the hash of every part
 * with the stored one and gives a changed part the next revision. A save through any path (the
 * editor's whole-app save, a builder tool, a restore) is therefore seen at the next reconcile, and
 * a save part by part reconciles under the app's row lock before it compares revisions. A part
 * that is gone answers revision 0; its row stays, so a part that comes back continues counting.
 *
 * Plain TypeScript that imports nothing: the database (or the caller's transaction) arrives as `q`.
 */

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export type PartRevision = { part: string; revision: number; hash: string; by: string | null; at: string | null };

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));

function toRevision(r: Record<string, unknown>): PartRevision {
    return { part: String(r.part), revision: Number(r.revision), hash: String(r.hash), by: typeof r.created_by === 'string' ? r.created_by : null, at: iso(r.created_at) };
}

/**
 * Bring the revisions of these parts in line with their hashes and answer them, keyed by part.
 * `inScope` names the parts this call speaks for (the definition's or the data model's), so a part
 * of the other kind is never read as gone. A part changed since the last reconcile is credited to
 * `actorId` (null when it came in by another path).
 */
export async function reconcileParts(q: Queryable, appId: string, hashes: Map<string, string>, inScope: (part: string) => boolean, actorId: string | null): Promise<Map<string, PartRevision>> {
    const { rows } = await q.query(`SELECT part, revision, hash, created_by, created_at FROM studio_app_part_revisions WHERE app_id = $1`, [appId]);
    const out = new Map<string, PartRevision>();
    for (const r of rows) {
        const rev = toRevision(r);
        if (inScope(rev.part)) out.set(rev.part, rev);
    }
    const changed = [...hashes].filter(([part, hash]) => out.get(part)?.hash !== hash);
    if (changed.length) {
        const written = await q.query(
            `INSERT INTO studio_app_part_revisions (app_id, part, revision, hash, created_by)
             SELECT $1, t.part, 1, t.hash, $4 FROM unnest($2::text[], $3::text[]) AS t(part, hash)
             ON CONFLICT (app_id, part) DO UPDATE
                SET revision = studio_app_part_revisions.revision + 1, hash = EXCLUDED.hash,
                    created_by = EXCLUDED.created_by, created_at = NOW()
              WHERE studio_app_part_revisions.hash <> EXCLUDED.hash
             RETURNING part, revision, hash, created_by, created_at`,
            [appId, changed.map(([p]) => p), changed.map(([, h]) => h), actorId]);
        for (const r of written.rows) out.set(String(r.part), toRevision(r));
    }
    for (const part of [...out.keys()]) if (!hashes.has(part)) out.delete(part);
    return out;
}

/** The revision a save is compared against: 0 for a part that does not exist (now). */
export function currentRevision(revisions: Map<string, PartRevision>, part: string): number {
    return revisions.get(part)?.revision ?? 0;
}
