/** Saved test rounds. Each detail belongs to an active test in an already authorised app.
 * A per-test foreign key removes that result on deletion, including on an app cascade.
 * The repeated head contains only aggregate counts, timing and draft identifiers. */
import { createRequire } from 'node:module';
import { retentionDays } from '../studioAppData/runPolicy.mts';
import type { Queryable } from './tests.mts';

type Obj = Record<string, unknown>;
export type SavedOutcome = { id: string; revision: number; status: string; runId?: string; detail: Obj };
export type RunQuery = { testId?: string; roundId?: string; runId?: string; offset: number; limit: number };
export const ROUNDS_PER_APP = 50;
const nodeRequire = createRequire(import.meta.url);
const active = `FROM studio_app_test_runs r
    JOIN studio_app_tests t ON r.test_id = t.id AND r.app_id = t.app_id AND t.undone_at IS NULL
    WHERE r.app_id = $1 AND ($2::int = 0 OR r.created_at >= NOW() - $2::int * INTERVAL '1 day')`;

// One statement per round. If any revision has disappeared, never save a misleading partial history.
const SAVE = `WITH wanted AS (
    SELECT * FROM jsonb_to_recordset($4::jsonb) AS w(id text, revision int, status text, log_id text, detail jsonb, pos int)
), matched AS (
    SELECT w.* FROM wanted w JOIN studio_app_tests t ON t.id = w.id AND t.revision = w.revision
    WHERE t.app_id = $1 AND t.undone_at IS NULL FOR KEY SHARE OF t
), saved AS (
    INSERT INTO studio_app_test_runs (app_id, round_id, test_id, status, run_id, head, detail, position)
    SELECT $1, $2, id, status, log_id, $3::jsonb, detail, pos FROM matched
    WHERE (SELECT COUNT(*) FROM matched) = (SELECT COUNT(*) FROM wanted)
    RETURNING 1
), older AS (
    SELECT round_id FROM studio_app_test_runs WHERE app_id = $1 GROUP BY round_id
    ORDER BY MAX(created_at) DESC, round_id DESC OFFSET $5
), pruned AS (
    DELETE FROM studio_app_test_runs WHERE app_id = $1 AND round_id IN (SELECT round_id FROM older)
    AND EXISTS (SELECT 1 FROM saved)
)
SELECT COUNT(*) AS n FROM saved`;

const object = (v: unknown): Obj => typeof v === 'string' ? JSON.parse(v) as Obj : v as Obj;

function page(rows: Obj[], q: RunQuery, returned: number) {
    const total = Number(rows[0]?.total ?? 0);
    const end = q.offset + returned;
    return { total, nextOffset: end < total ? end : null };
}

export function makeTestRunStore(db: Queryable, ready: () => Promise<unknown>, days = retentionDays) {
    async function record(appId: string, roundId: string, head: Obj, outcomes: SavedOutcome[]) {
        if (!outcomes.length) return false;
        await ready();
        const data = outcomes.map(({ runId, ...outcome }, pos) => ({ ...outcome, log_id: runId ?? null, pos }));
        const { rows } = await db.query(SAVE, [appId, roundId, JSON.stringify(head), JSON.stringify(data), ROUNDS_PER_APP - 1]);
        return Number(rows[0]?.n) === data.length;
    }

    async function list(appId: string, q: RunQuery) {
        await ready();
        const retention = days();
        const { rows } = await db.query(
            `WITH newest AS (
                 SELECT DISTINCT ON (r.round_id) r.head, r.round_id, r.created_at, r.status, r.run_id
                 ${active} AND ($3::text IS NULL OR r.test_id = $3)
                 ORDER BY r.round_id, r.position
             ), paged AS (
                 SELECT * FROM newest ORDER BY created_at DESC, round_id DESC LIMIT $4 OFFSET $5
             )
             SELECT paged.*, n.total FROM (SELECT COUNT(*) AS total FROM newest) n
             LEFT JOIN paged ON TRUE ORDER BY paged.created_at DESC, paged.round_id DESC`,
            [appId, retention, q.testId ?? null, q.limit, q.offset],
        );
        const runs = rows.filter(r => r.round_id !== null).map(r => ({
            ...object(r.head), roundId: r.round_id,
            ...(q.testId ? { testId: q.testId, status: r.status, runId: r.run_id } : {}),
        }));
        return { runs, ...page(rows, q, runs.length), retentionDays: retention, maxRounds: ROUNDS_PER_APP };
    }

    async function get(appId: string, q: RunQuery) {
        await ready();
        // Keep the head even if the last page disappears after a test is removed.
        // Test names and targets are editable free text. Read them separately from app_get_test.
        const { rows } = await db.query(
            `WITH latest AS (
                 SELECT r.round_id, r.head ${active}
                    AND ($3::text IS NULL OR r.test_id = $3) AND ($4::text IS NULL OR r.round_id = $4)
                    AND ($5::text IS NULL OR r.run_id = $5)
                 ORDER BY r.created_at DESC, r.round_id DESC LIMIT 1
             ), outcomes AS (
                 SELECT r.detail, r.position, t.kind, t.revision
                 ${active} AND r.round_id = (SELECT round_id FROM latest)
                     AND ($3::text IS NULL OR r.test_id = $3) AND ($5::text IS NULL OR r.run_id = $5)
             ), paged AS (
                 SELECT * FROM outcomes ORDER BY position LIMIT $6 OFFSET $7
             )
             SELECT latest.*, paged.*, (SELECT COUNT(*) FROM outcomes) AS total FROM latest
             LEFT JOIN paged ON TRUE ORDER BY paged.position`,
            [appId, days(), q.testId ?? null, q.roundId ?? null, q.runId ?? null, q.limit, q.offset],
        );
        if (!rows.length) return null;
        const tests = rows.filter(r => r.position !== null).map(r => ({
            ...object(r.detail), kind: r.kind, currentRevision: r.revision,
        }));
        return { ...object(rows[0].head), roundId: rows[0].round_id, ...page(rows, q, tests.length), tests };
    }

    async function prune() {
        const keep = days();
        if (!keep) return 0;
        await ready();
        const res = await db.query(
            `DELETE FROM studio_app_test_runs WHERE (app_id, round_id, test_id) IN (
                SELECT app_id, round_id, test_id FROM studio_app_test_runs
                WHERE created_at < NOW() - $1::int * INTERVAL '1 day' ORDER BY created_at LIMIT 5000
            )`, [keep]);
        return res.rowCount ?? res.affectedRows ?? 0;
    }
    return { record, list, get, prune };
}

export type TestRunStore = ReturnType<typeof makeTestRunStore>;

export function testRunStore(): TestRunStore {
    return makeTestRunStore(
        { query: (sql, params) => nodeRequire('../../db').run(sql, params) },
        () => nodeRequire('../studioAppStore').ready,
    );
}
