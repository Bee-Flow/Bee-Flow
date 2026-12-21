// @typecheck strict
'use strict';

/** @type {WeakSet<object>} */
const hasStages = new WeakSet();

/**
 * SQL counterpart of definitionForRun's settings selection. Both background
 * jobs use the row aliased as a. Check stage membership in the same statement
 * as the claim/delete, never from a cached project. During initial setup the
 * projects schema may not exist yet, in which case there are no stages.
 * @param {{query: (sql: string) => Promise<{rows: unknown[]}>}} db
 */
async function settingsSql(db) {
    if (!hasStages.has(db)) {
        const { rows } = await db.query(
            `SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('projects')
              AND attname IN ('stage_of', 'stage') AND NOT attisdropped`,
        );
        if (rows.length !== 2) return 'a.definition_json';
        hasStages.add(db);
    }
    return `(CASE WHEN EXISTS (SELECT 1 FROM projects pr WHERE pr.id = a.project_id
                             AND pr.stage_of IS NOT NULL AND pr.stage IN ('uat', 'prd'))
                THEN CASE WHEN a.live_version IS NOT NULL THEN a.live_definition_json END
                ELSE a.definition_json END)`;
}

// A terminal leg can still contain the checkpoint a running or paused
// descendant needs. Both retention jobs and their preview alias the candidate
// as history so the same test guards every path, including an unlinked head.
const TERMINAL_HISTORY_SQL = `history.status IN ('success', 'error', 'cancelled')
    AND NOT EXISTS (
        SELECT 1 FROM automation_runs waiting
         WHERE COALESCE(waiting.root_run_id, waiting.id) = COALESCE(history.root_run_id, history.id)
           AND waiting.status IN ('awaiting_time', 'awaiting_callback', 'awaiting_approval', 'awaiting_form', 'queued', 'running')
    )`;

module.exports = { settingsSql, TERMINAL_HISTORY_SQL };
