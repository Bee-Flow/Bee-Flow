// @typecheck strict
/**
 * Golden runs: a finished run kept as the reference a later replay is compared
 * with. The row holds the run's id, a label and the paths the comparison
 * ignores. The last replay's outcome is kept as a verdict only
 * ({status, summary, errorCode}): never a value of either run.
 */

'use strict';

const { newId, toIso, fromJson } = require('./automationTestingCases');

/**
 * @typedef {{ id: string, automation_id: string, run_id: string, label?: string | null, ignore_paths?: unknown,
 *   created_by?: string | null, created_at?: Date | string | null, last_replay_json?: unknown,
 *   last_replay_run_id?: string | null, last_replay_at?: Date | string | null }} GoldenRow
 */

/** @param {GoldenRow} r */
function rowToGolden(r) {
    // setGoldenReplay always writes a status.
    const replay = /** @type {{ status: string, summary?: string | null, errorCode?: string | null } | null} */ (fromJson(r.last_replay_json, null));
    return {
        id: r.id,
        automationId: r.automation_id,
        runId: r.run_id,
        label: r.label ?? null,
        ignorePaths: fromJson(r.ignore_paths, []),
        createdBy: r.created_by ?? null,
        createdAt: toIso(r.created_at),
        lastReplay: replay ? {
            status: replay.status ?? null,
            summary: replay.summary ?? null,
            errorCode: replay.errorCode ?? null,
            replayRunId: r.last_replay_run_id ?? null,
            at: toIso(r.last_replay_at),
        } : null,
    };
}

/**
 * @typedef {{ query: (sql: string, params?: any[]) => Promise<{ rows: any[], rowCount?: number|null }> }} Query
 * @typedef {ReturnType<typeof rowToGolden>} Entry
 * @typedef {{ selected: Entry[], claimId: string }} Claim
 * @typedef {Query & {tx: (fn: (client: Query) => Promise<Claim>) => Promise<Claim>}} GoldenDb
 */

/**
 * Lock the parent first. A concurrent request, even for disjoint ids, reads
 * the first request's reservation after it commits. No lock spans a run.
 * @param {GoldenDb} db
 * @param {() => Promise<void>} ready
 */
function replayClaims(db, ready) {
    /** @param {string} automationId @param {(rows: Entry[]) => Entry[]} select */
    async function reserveGoldenReplay(automationId, select) {
        await ready();
        return db.tx(async (client) => {
            await client.query('SELECT id FROM automations WHERE id = $1 FOR UPDATE', [automationId]);
            const { rows } = await client.query(
                'SELECT * FROM automation_golden_runs WHERE automation_id = $1 ORDER BY created_at DESC, id FOR UPDATE',
                [automationId],
            );
            const selected = select(rows.map(rowToGolden));
            const claimId = newId('replay_');
            if (selected.length) {
                await client.query(
                    `UPDATE automation_golden_runs
                        SET last_replay_json = $3::json, last_replay_run_id = NULL, last_replay_at = NOW()
                      WHERE automation_id = $1 AND id = ANY($2::text[])`,
                    [automationId, selected.map(g => g.id), JSON.stringify({ status: 'running', claimId })],
                );
            }
            return { selected, claimId };
        });
    }

    /** @param {string} automationId @param {string} claimId */
    async function renewGoldenReplay(automationId, claimId) {
        await ready();
        const result = await db.query(
            `UPDATE automation_golden_runs SET last_replay_at = NOW()
              WHERE automation_id = $1 AND last_replay_json->>'claimId' = $2`,
            [automationId, claimId],
        );
        return !!result.rowCount;
    }
    return { reserveGoldenReplay, renewGoldenReplay };
}

/**
 * @param {GoldenDb} db
 * @param {() => Promise<void>} ready
 */
function makeGoldens(db, ready) {
    /**
     * @param {string} sql
     * @param {unknown[]} [params]
     */
    const q = async (sql, params) => { await ready(); return db.query(sql, params); };

    /** @param {{ automationId: string, runId: string, label?: string | null, ignorePaths?: string[], createdBy?: string | null }} opts */
    async function createGolden({ automationId, runId, label, ignorePaths, createdBy }) {
        const { rows } = await q(
            `INSERT INTO automation_golden_runs (id, automation_id, run_id, label, ignore_paths, created_by)
             VALUES ($1, $2, $3, $4, $5::json, $6)
             ON CONFLICT (run_id) DO UPDATE SET label = EXCLUDED.label, ignore_paths = EXCLUDED.ignore_paths
             RETURNING *`,
            [newId('gold_'), automationId, runId, label ?? null, JSON.stringify(ignorePaths ?? []), createdBy ?? null],
        );
        return rowToGolden(rows[0]);
    }

    /** @param {string} automationId @param {string} goldenId */
    async function getGolden(automationId, goldenId) {
        const { rows } = await q('SELECT * FROM automation_golden_runs WHERE automation_id = $1 AND id = $2', [automationId, goldenId]);
        return rows[0] ? rowToGolden(rows[0]) : null;
    }

    /** @param {string} runId */
    async function getGoldenByRun(runId) {
        const { rows } = await q('SELECT * FROM automation_golden_runs WHERE run_id = $1', [runId]);
        return rows[0] ? rowToGolden(rows[0]) : null;
    }

    /** @param {string} automationId */
    async function listGoldens(automationId) {
        const { rows } = await q('SELECT * FROM automation_golden_runs WHERE automation_id = $1 ORDER BY created_at DESC, id', [automationId]);
        return rows.map(rowToGolden);
    }

    /** @param {string} automationId */
    async function countGoldens(automationId) {
        const { rows } = await q('SELECT COUNT(*)::int AS n FROM automation_golden_runs WHERE automation_id = $1', [automationId]);
        return Number(rows[0]?.n || 0);
    }

    /** @param {string} runId */
    async function deleteGoldenByRun(runId) {
        const { rows } = await q('DELETE FROM automation_golden_runs WHERE run_id = $1 RETURNING id', [runId]);
        return rows.length > 0;
    }

    /** Record a replay's verdict. Nothing but status, summary and errorCode is kept. */
    /** @param {string} goldenId @param {{ status: string, summary?: unknown, replayRunId?: string | null, errorCode?: string | null }} verdict @param {string|null} [claimId] */
    async function setGoldenReplay(goldenId, { status, summary = null, replayRunId = null, errorCode = null }, claimId = null) {
        // A worker whose lease expired cannot overwrite its replacement's verdict.
        const r = await q(
            `UPDATE automation_golden_runs
                SET last_replay_json = $2::json, last_replay_run_id = $3, last_replay_at = NOW()
              WHERE id = $1 AND (last_replay_json->>'claimId') IS NOT DISTINCT FROM $4::text`,
            [goldenId, JSON.stringify({ status, summary, errorCode }), replayRunId, claimId],
        );
        return !!r.rowCount;
    }

    return { createGolden, getGolden, getGoldenByRun, listGoldens, countGoldens, deleteGoldenByRun, setGoldenReplay, ...replayClaims(db, ready) };
}

module.exports = { makeGoldens, rowToGolden };
