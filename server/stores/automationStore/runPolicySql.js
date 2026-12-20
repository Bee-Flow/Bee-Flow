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

module.exports = { settingsSql };
