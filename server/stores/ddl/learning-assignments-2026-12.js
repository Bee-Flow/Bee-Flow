// @typecheck strict
/**
 * Learning assignments: an organisation admin gives a course or a learning path to a group (or to everyone in the
 * organisation), with an optional due date. Idempotent boot DDL that stores/learningAssignmentStore.mts applies once
 * the organisations table is there.
 *
 * - `learning_assignments`: one row per assignment, owned by its organisation (ON DELETE CASCADE). `created_by` names
 *   the admin who assigned it and is cleared when that account is erased (stores/user/erasureCoverage.js,
 *   `detached`); the assignment stays, it is the organisation's.
 * - `learning_assignment_reminders`: when the reminder job last wrote to a person about an assignment, so it writes
 *   at most once per interval. Goes with the assignment (ON DELETE CASCADE) and with the person's account
 *   (erasureCoverage, `deleted`).
 */

const LEARNING_ASSIGNMENTS_DDL = Object.freeze([
    `CREATE TABLE IF NOT EXISTS learning_assignments (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        audience_type TEXT NOT NULL,
        group_id TEXT,
        due_date DATE,
        remind BOOLEAN NOT NULL DEFAULT TRUE,
        created_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    'CREATE INDEX IF NOT EXISTS idx_learning_assignments_org ON learning_assignments (organization_id, created_at)',
    `CREATE TABLE IF NOT EXISTS learning_assignment_reminders (
        assignment_id TEXT NOT NULL REFERENCES learning_assignments(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        last_sent_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (assignment_id, user_id)
    )`,
]);

module.exports = { LEARNING_ASSIGNMENTS_DDL };
