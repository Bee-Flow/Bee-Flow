// @typecheck strict
/**
 * The projects a person pinned to the sidebar (2026-11), as idempotent boot DDL that stores/projectSidebarPins.mts
 * applies once the projects table is there (stores/projectStore.js initDB).
 *
 * One row per (person, project): a pin is that person's own shortcut and nobody else sees it. It goes with the
 * project (ON DELETE CASCADE) and with the person's account (stores/user/erasureCoverage.js, `deleted`). A pin on a
 * project the person can no longer open is never shown: GET /api/projects lists only the projects they can see.
 */

const PROJECT_SIDEBAR_PINS_DDL = Object.freeze([
    `CREATE TABLE IF NOT EXISTS project_sidebar_pins (
        user_id TEXT NOT NULL,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, project_id)
    )`,
]);

module.exports = { PROJECT_SIDEBAR_PINS_DDL };
