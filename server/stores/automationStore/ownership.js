// @typecheck strict
const { initDB, getAll } = require('./core');
const { PERSON_FACING_SQL } = require('./personFacing.mts');

const SIZE = 100;

// Personal automations and reusable Steps can be transferred individually.
// Managed copies belong to their stage. Show the people blocking removal
// of that stage once each, including on paused or not-yet-deployed stages.
const PERSONAL = `
    FROM automations a
    JOIN users u ON u.id = a.user_id AND u."organizationId" = $1
    WHERE COALESCE(a.organization_id, u."organizationId") = $1
      AND a.kind IN ('automation', 'block') AND a.deleted_at IS NULL
      AND ${PERSON_FACING_SQL}
      AND NOT EXISTS (SELECT 1 FROM solution_stages s WHERE s.project_id = a.project_id)
      AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = a.project_id AND p.stage_of IS NOT NULL)`;

const STAGES = `
    FROM solution_stages s
    LEFT JOIN projects p ON p.id = s.project_id AND p.organization_id = $1
    JOIN users u ON (u.id = s.run_as_user_id OR u.id = p.owner_id) AND u."organizationId" = $1
    WHERE s.organization_id = $1`;

/**
 * Include disabled accounts so that an admin can still find the work they
 * left behind. A service identity is not a user and has no directory entry.
 * @param {string} orgId
 * @param {{ ownerId?: string, q?: string, page?: number }} query
 */
async function listOwnerDependencies(orgId, { ownerId, q = '', page = 0 }) {
    if (!orgId) return { rows: [], more: false };
    await initDB();
    await require('../projectStore').initDB();
    await require('../solutionStageStore').initDB();
    const rows = ownerId ? await getAll(`
        SELECT a.id, a.title, a.kind, a.is_active AS enabled,
               NULL AS "solutionId", NULL AS stage, FALSE AS "runsAs", FALSE AS "ownsStage"
        ${PERSONAL} AND u.id = $2
        UNION ALL
        SELECT s.project_id, (SELECT d.name FROM projects d WHERE d.id = s.solution_id AND d.organization_id = $1),
               'stage', s.enabled, s.solution_id, s.stage,
               u.id = s.run_as_user_id, COALESCE(u.id = p.owner_id, FALSE)
        ${STAGES} AND u.id = $2
        ORDER BY kind, id LIMIT $3 OFFSET $4`, [orgId, ownerId, SIZE + 1, page * SIZE])
        : await getAll(`
        WITH holders AS (
            SELECT u.id ${PERSONAL} UNION SELECT u.id ${STAGES}
        ), names AS (
            SELECT u.id, COALESCE(u.status, 'active') = 'active' AS active,
                   COALESCE(NULLIF(TRIM(u."displayName"), ''), NULLIF(u.username, ''), u.id) AS label
              FROM users u JOIN holders USING (id)
             WHERE u."organizationId" = $1
        ), directory AS (
            SELECT id, active, CASE WHEN STRPOS(label, '@') > 0 THEN id ELSE label END AS name FROM names
        )
        SELECT * FROM directory WHERE STRPOS(LOWER(name), LOWER($2)) > 0
        ORDER BY name, id LIMIT $3 OFFSET $4`, [orgId, q, SIZE + 1, page * SIZE]);
    return { rows: rows.slice(0, SIZE), more: rows.length > SIZE };
}

module.exports = { listOwnerDependencies };
