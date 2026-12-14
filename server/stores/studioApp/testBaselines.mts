/**
 * stores/studioApp/testBaselines.mts: the baselines of the screen tests (studio_app_test_baselines).
 *
 * A baseline is what a screen looked like, written down as text, the last time a person approved
 * it. One row per test, with:
 *   snapshot / revision / stamp / def_hash / approved_by / approved_at   the approved baseline; the
 *                          revision counts the approvals, the stamp is the renderer it was
 *                          approved on, def_hash the app definition it was drawn from
 *   proposed_*             what the assistant, or a run that found no baseline or a different
 *                          look, proposes (the newest only); only a person turns it into the
 *                          baseline (approveProposal); a proposal never changes what a test judges by
 * The texts are a test's own artefacts: capped (STUDIO_APP_TEST_SNAPSHOT_BYTES), erased with the
 * person whose value they hold (appStudio/goLive/testErase.mts), never exported with their history.
 * Every query is keyed by an app id the caller has ALREADY authorised. Plain TypeScript that imports
 * nothing: the database arrives as `db`, the init as `ready`.
 */

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null; affectedRows?: number }>;
}

export const BASELINES_DDL = `
        CREATE TABLE IF NOT EXISTS studio_app_test_baselines (
            test_id TEXT PRIMARY KEY REFERENCES studio_app_tests(id) ON DELETE CASCADE,
            app_id TEXT NOT NULL REFERENCES studio_apps(id) ON DELETE CASCADE,
            snapshot TEXT,
            revision INTEGER NOT NULL DEFAULT 0,
            stamp TEXT,
            def_hash TEXT,
            approved_by TEXT,
            approved_at TIMESTAMPTZ,
            proposed_snapshot TEXT,
            proposed_stamp TEXT,
            proposed_def_hash TEXT,
            proposed_by TEXT,
            proposed_at TIMESTAMPTZ
        );
        CREATE INDEX IF NOT EXISTS idx_studio_app_test_baselines_app ON studio_app_test_baselines(app_id);
`;

/** One part of a baseline: the text, the renderer it was drawn on and the definition it was drawn from. */
export type Drawing = { snapshot: string; stamp: string; defHash: string };

export type BaselineRow = {
    testId: string; appId: string; revision: number;
    approved: (Drawing & { by: string | null; at: string | null }) | null;
    proposed: (Drawing & { by: string | null; at: string | null }) | null;
};

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const changed = (r: { rowCount?: number | null; affectedRows?: number }): number => r.rowCount ?? r.affectedRows ?? 0;

function toBaseline(row: Record<string, unknown>): BaselineRow {
    const snapshot = text(row.snapshot);
    const proposed = text(row.proposed_snapshot);
    return {
        testId: String(row.test_id), appId: String(row.app_id), revision: Number(row.revision ?? 0),
        approved: snapshot === null ? null : { snapshot, stamp: text(row.stamp) ?? '', defHash: text(row.def_hash) ?? '', by: text(row.approved_by), at: iso(row.approved_at) },
        proposed: proposed === null ? null : { snapshot: proposed, stamp: text(row.proposed_stamp) ?? '', defHash: text(row.proposed_def_hash) ?? '', by: text(row.proposed_by), at: iso(row.proposed_at) },
    };
}

export function makeBaselineStore(db: Queryable, { ready = async () => {} }: { ready?: () => Promise<unknown> } = {}) {
    /** The baseline of one test of the app, or null. */
    async function getBaseline(appId: string, testId: string): Promise<BaselineRow | null> {
        await ready();
        const { rows } = await db.query('SELECT * FROM studio_app_test_baselines WHERE app_id = $1 AND test_id = $2', [appId, testId]);
        return rows[0] ? toBaseline(rows[0]) : null;
    }

    /** Every baseline of the app, with its test id. */
    async function listBaselines(appId: string): Promise<BaselineRow[]> {
        await ready();
        const { rows } = await db.query('SELECT * FROM studio_app_test_baselines WHERE app_id = $1 ORDER BY test_id', [appId]);
        return rows.map(toBaseline);
    }

    /** Put a proposal on the test (the assistant, or a run that found no baseline); never touches the approved baseline. */
    async function propose(appId: string, testId: string, d: Drawing, userId: string | null): Promise<void> {
        await ready();
        await db.query(
            `INSERT INTO studio_app_test_baselines (test_id, app_id, proposed_snapshot, proposed_stamp, proposed_def_hash, proposed_by, proposed_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW())
             ON CONFLICT (test_id) DO UPDATE SET proposed_snapshot = EXCLUDED.proposed_snapshot, proposed_stamp = EXCLUDED.proposed_stamp,
                 proposed_def_hash = EXCLUDED.proposed_def_hash, proposed_by = EXCLUDED.proposed_by, proposed_at = NOW()`,
            [testId, appId, d.snapshot, d.stamp, d.defHash, userId],
        );
    }

    /**
     * A person approves what is proposed: it becomes the baseline, the revision goes up by one, the
     * proposal is cleared. `expectRevision` guards a person who looked at an older state. Answers the
     * new revision, null when there is nothing proposed, or 'stale' when the baseline moved meanwhile.
     */
    async function approveProposal(appId: string, testId: string, userId: string, expectRevision?: number): Promise<number | null | 'stale'> {
        await ready();
        const { rows } = await db.query(
            `UPDATE studio_app_test_baselines
                SET snapshot = proposed_snapshot, stamp = proposed_stamp, def_hash = proposed_def_hash, revision = revision + 1,
                    approved_by = $3, approved_at = NOW(),
                    proposed_snapshot = NULL, proposed_stamp = NULL, proposed_def_hash = NULL, proposed_by = NULL, proposed_at = NULL
              WHERE app_id = $1 AND test_id = $2 AND proposed_snapshot IS NOT NULL AND ($4::int IS NULL OR revision = $4)
              RETURNING revision`,
            [appId, testId, userId, expectRevision ?? null],
        );
        if (rows[0]) return Number(rows[0].revision);
        const present = await getBaseline(appId, testId);
        return present?.proposed && expectRevision !== undefined && present.revision !== expectRevision ? 'stale' : null;
    }

    /** Drop a proposal a person does not want. */
    async function dropProposal(appId: string, testId: string): Promise<boolean> {
        await ready();
        const r = await db.query(
            `UPDATE studio_app_test_baselines SET proposed_snapshot = NULL, proposed_stamp = NULL, proposed_def_hash = NULL, proposed_by = NULL, proposed_at = NULL
              WHERE app_id = $1 AND test_id = $2 AND proposed_snapshot IS NOT NULL`,
            [appId, testId],
        );
        return changed(r) > 0;
    }

    /** A baseline carried in by an import or an installed template: it arrives as a proposal, never as an approval. */
    async function importProposal(appId: string, testId: string, d: Drawing): Promise<void> {
        await propose(appId, testId, d, null);
    }

    /** Remove the baseline of one test. */
    async function deleteBaseline(appId: string, testId: string): Promise<boolean> {
        await ready();
        const r = await db.query('DELETE FROM studio_app_test_baselines WHERE app_id = $1 AND test_id = $2', [appId, testId]);
        return changed(r) > 0;
    }

    /**
     * Every baseline of the app whose text holds `value` (compared without regard to case when the
     * value has an at-sign, as the warehouse compares an e-mail address) is removed, so it lapses and a
     * person approves the screen again. Answers how many went.
     */
    async function eraseValue(appId: string, value: string): Promise<number> {
        await ready();
        const needle = value.trim();
        if (!needle) return 0;
        const caseless = needle.includes('@');
        const hay = (col: string) => (caseless ? `lower(${col})` : col);
        const r = await db.query(
            `DELETE FROM studio_app_test_baselines WHERE app_id = $1 AND (
                strpos(${hay('COALESCE(snapshot, \'\')')}, $2) > 0 OR strpos(${hay('COALESCE(proposed_snapshot, \'\')')}, $2) > 0)`,
            [appId, caseless ? needle.toLowerCase() : needle],
        );
        return changed(r);
    }

    return { getBaseline, listBaselines, propose, approveProposal, dropProposal, importProposal, deleteBaseline, eraseValue };
}

export type BaselineStore = ReturnType<typeof makeBaselineStore>;
