/**
 * Learning assignments on `learning_assignments` and `learning_assignment_reminders`
 * (stores/ddl/learning-assignments-2026-12.js).
 *
 * An assignment is an organisation's: every read and write names the organisation, and a row of another
 * organisation is never found (a removal of a foreign id answers false, the route turns that into its 404).
 * Who an assignment reaches (a group, or everyone) and how far each person is, is not this store's question:
 * learning/assignments.mts works that out from the members and their progress.
 *
 * At most LEARNING_ASSIGNMENTS_MAX_PER_ORG assignments per organisation (0 = unlimited), checked in the
 * INSERT itself. A soft cap: under READ COMMITTED two saves at the same moment can both see room and both
 * land, so an organisation can end a few over it. It guards against runaway growth, not an exact count.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const nodeRequire = createRequire(import.meta.url);

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export type AssignmentTargetType = 'course' | 'path';
export type AssignmentAudienceType = 'everyone' | 'group';

export interface LearningAssignment {
    id: string;
    orgId: string;
    targetType: AssignmentTargetType;
    targetId: string;
    audienceType: AssignmentAudienceType;
    groupId: string | null;
    /** YYYY-MM-DD, or null without a due date. */
    dueDate: string | null;
    remind: boolean;
    createdBy: string | null;
    createdAt: string;
}

export interface NewAssignment {
    targetType: AssignmentTargetType;
    targetId: string;
    audienceType: AssignmentAudienceType;
    groupId?: string | null;
    dueDate?: string | null;
    remind?: boolean;
}

export interface ReminderMark {
    assignmentId: string;
    userId: string;
    lastSentAt: string;
}

export interface LearningAssignmentStore {
    /** The organisation's assignments, oldest first. */
    listForOrg(orgId: string): Promise<LearningAssignment[]>;
    /** Every assignment with reminders on whose reminder window is still open at `now` (the reminder job). */
    listRemindable(now: Date): Promise<LearningAssignment[]>;
    /** The new assignment, or null when the organisation is at its cap. */
    create(orgId: string, input: NewAssignment, actorId: string | null): Promise<LearningAssignment | null>;
    /** False when the organisation has no assignment with this id. */
    remove(orgId: string, id: string): Promise<boolean>;
    /** When the reminder job last wrote to each person about these assignments. */
    reminderMarks(assignmentIds: string[]): Promise<ReminderMark[]>;
    markReminded(assignmentId: string, userId: string, at: Date): Promise<void>;
}

/** A reminder window stays open this long after the due date. */
export const REMIND_AFTER_DUE_DAYS = 30;
/** Without a due date, reminders stop this long after the assignment was made. */
export const REMIND_WITHOUT_DUE_DAYS = 60;

const COLUMNS = `id, organization_id, target_type, target_id, audience_type, group_id,
    to_char(due_date, 'YYYY-MM-DD') AS due_date, remind, created_by, created_at`;

function iso(value: unknown): string {
    if (value instanceof Date) return value.toISOString();
    const d = new Date(String(value));
    return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}

function toAssignment(r: Record<string, unknown>): LearningAssignment {
    return {
        id: String(r.id),
        orgId: String(r.organization_id),
        targetType: r.target_type === 'path' ? 'path' : 'course',
        targetId: String(r.target_id),
        audienceType: r.audience_type === 'group' ? 'group' : 'everyone',
        groupId: r.group_id == null ? null : String(r.group_id),
        dueDate: r.due_date == null ? null : String(r.due_date),
        remind: r.remind !== false,
        createdBy: r.created_by == null ? null : String(r.created_by),
        createdAt: iso(r.created_at),
    };
}

/** The cap per organisation, read fresh so a test (or an operator) can change it. 0 = unlimited. */
export function maxPerOrg(env: Record<string, string | undefined> = process.env): number {
    const { envCap } = nodeRequire('../utils/envNumber.mts') as { envCap: (name: string, fallback: number, env?: Record<string, string | undefined>) => number };
    return envCap('LEARNING_ASSIGNMENTS_MAX_PER_ORG', 500, env);
}

export function makeLearningAssignmentStore(
    db: Queryable,
    { ready = async () => {}, env = process.env }: { ready?: () => Promise<unknown>; env?: Record<string, string | undefined> } = {},
): LearningAssignmentStore {
    return {
        async listForOrg(orgId) {
            await ready();
            const { rows } = await db.query(`SELECT ${COLUMNS} FROM learning_assignments WHERE organization_id = $1 ORDER BY created_at, id`, [orgId]);
            return rows.map(toAssignment);
        },
        async listRemindable(now) {
            await ready();
            const { rows } = await db.query(
                `SELECT ${COLUMNS} FROM learning_assignments
                 WHERE remind = TRUE
                   AND ((due_date IS NOT NULL AND due_date >= ($1::timestamptz - make_interval(days => $2))::date)
                     OR (due_date IS NULL AND created_at >= $1::timestamptz - make_interval(days => $3)))
                 ORDER BY organization_id, created_at, id`,
                [now.toISOString(), REMIND_AFTER_DUE_DAYS, REMIND_WITHOUT_DUE_DAYS],
            );
            return rows.map(toAssignment);
        },
        async create(orgId, input, actorId) {
            await ready();
            const cap = maxPerOrg(env);
            const { rows } = await db.query(
                `INSERT INTO learning_assignments (id, organization_id, target_type, target_id, audience_type, group_id, due_date, remind, created_by)
                 SELECT $1, $2, $3, $4, $5, $6, $7::date, $8, $9
                 WHERE $10::int = 0 OR (SELECT COUNT(*) FROM learning_assignments WHERE organization_id = $2) < $10::int
                 RETURNING ${COLUMNS}`,
                [
                    randomUUID(), orgId, input.targetType, input.targetId, input.audienceType,
                    input.audienceType === 'group' ? (input.groupId || null) : null,
                    input.dueDate || null, input.remind !== false, actorId, cap,
                ],
            );
            return rows.length ? toAssignment(rows[0]) : null;
        },
        async remove(orgId, id) {
            await ready();
            const { rows } = await db.query('DELETE FROM learning_assignments WHERE organization_id = $1 AND id = $2 RETURNING id', [orgId, id]);
            return rows.length > 0;
        },
        async reminderMarks(assignmentIds) {
            if (!assignmentIds.length) return [];
            await ready();
            const { rows } = await db.query(
                'SELECT assignment_id, user_id, last_sent_at FROM learning_assignment_reminders WHERE assignment_id = ANY($1::text[])',
                [assignmentIds],
            );
            return rows.map((r) => ({ assignmentId: String(r.assignment_id), userId: String(r.user_id), lastSentAt: iso(r.last_sent_at) }));
        },
        async markReminded(assignmentId, userId, at) {
            await ready();
            await db.query(
                `INSERT INTO learning_assignment_reminders (assignment_id, user_id, last_sent_at) VALUES ($1, $2, $3)
                 ON CONFLICT (assignment_id, user_id) DO UPDATE SET last_sent_at = EXCLUDED.last_sent_at`,
                [assignmentId, userId, at.toISOString()],
            );
        },
    };
}

type RealDb = { pool: Queryable; exec: (sql: string) => Promise<unknown> };
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };
const realDb = (): RealDb => nodeRequire('../db.js') as RealDb;

/** The schema init (ledgered, memoised); storeModules.js starts it at boot. After the user schema: the table refers to organizations. */
export const initDB: () => Promise<void> = (nodeRequire('./lib/storeInit.js') as StoreInit).makeStoreInit('LearningAssignmentStore', async () => {
    await (nodeRequire('./user/schema.js') as { initDB: () => Promise<unknown> }).initDB();
    const { LEARNING_ASSIGNMENTS_DDL } = nodeRequire('./ddl/learning-assignments-2026-12.js') as { LEARNING_ASSIGNMENTS_DDL: readonly string[] };
    const db = realDb();
    for (const sql of LEARNING_ASSIGNMENTS_DDL) await db.exec(sql);
});

let defaultStore: LearningAssignmentStore | null = null;

/** The store on the server's pool. */
export function learningAssignmentStore(): LearningAssignmentStore {
    if (!defaultStore) defaultStore = makeLearningAssignmentStore({ query: (sql, params) => realDb().pool.query(sql, params) }, { ready: initDB });
    return defaultStore;
}
