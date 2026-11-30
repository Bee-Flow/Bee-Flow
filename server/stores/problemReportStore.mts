/**
 * Problem reports: what a member sends to their own organisation's administrators with "Report a problem" (the user
 * menu, a failed answer, the thumbs-down form), and the administrators' triage of it.
 *
 *   problem_reports  one report: the organisation and the member, a status (new, looking, solved), the description
 *                    and the optional conversation (both stored as core/feedback/sealedText.mts hands them over:
 *                    encrypted where the organisation encrypts messages), and `context_json`, the facts attached
 *                    automatically: ids, the screen, the app version, reference numbers of failed requests and the
 *                    timing of the last answer. Numbers and ids only, built from an allow-list by the route.
 *
 * The attached conversation is removed after a retention period (core/feedback/retention.mts); the report stays.
 * The rows go with the member's account (stores/user/erasureCoverage.js) and with the organisation
 * (stores/user/orgErasure.js).
 */

import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
export interface ReportDb {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    getOne: (sql: string, params?: unknown[]) => Promise<Row | null>;
    run: (sql: string, params?: unknown[]) => Promise<{ rowCount?: number | null } | unknown>;
}

export const REPORT_STATUSES = ['new', 'looking', 'solved'] as const;
export type ReportStatus = typeof REPORT_STATUSES[number];

export const PROBLEM_REPORT_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS problem_reports (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        user_id TEXT,
        status TEXT NOT NULL DEFAULT 'new',
        comment TEXT NOT NULL,
        conversation_id TEXT,
        snapshot TEXT,
        context_json TEXT NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        solved_at TIMESTAMPTZ
    )`,
    'CREATE INDEX IF NOT EXISTS idx_problem_reports_org ON problem_reports (organization_id, created_at DESC)',
]);

export interface ReportRow {
    id: string;
    organizationId: string;
    userId: string | null;
    userName: string | null;
    status: ReportStatus;
    comment: string;
    conversationId: string | null;
    hasSnapshot: boolean;
    context: Record<string, unknown>;
    createdAt: string;
    updatedAt: string;
    solvedAt: string | null;
}

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));

function parseContext(v: unknown): Record<string, unknown> {
    if (typeof v !== 'string') return {};
    try {
        const parsed: unknown = JSON.parse(v);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

function toReport(r: Row): ReportRow {
    const status = REPORT_STATUSES.includes(r.status as ReportStatus) ? r.status as ReportStatus : 'new';
    return {
        id: String(r.id),
        organizationId: String(r.organization_id),
        userId: (r.user_id as string | null) ?? null,
        userName: (r.user_name as string | null) ?? null,
        status,
        comment: String(r.comment ?? ''),
        conversationId: (r.conversation_id as string | null) ?? null,
        hasSnapshot: r.snapshot !== null && r.snapshot !== undefined,
        context: parseContext(r.context_json),
        createdAt: iso(r.created_at) ?? '',
        updatedAt: iso(r.updated_at) ?? '',
        solvedAt: iso(r.solved_at),
    };
}

const SELECT = `SELECT r.id, r.organization_id, r.user_id, r.status, r.comment, r.conversation_id, r.snapshot, r.context_json,
                       r.created_at, r.updated_at, r.solved_at,
                       COALESCE(u."displayName", u.username) AS user_name
                FROM problem_reports r LEFT JOIN users u ON u.id = r.user_id`;

export function makeProblemReportStore({ db = nodeRequire('../db.js') as ReportDb, ready = async () => {} }: { db?: ReportDb; ready?: () => Promise<unknown> } = {}) {
    return {
        /** Store a report; `comment` and `snapshot` arrive as the values to store (sealed or plain). */
        async create(p: { id?: string; organizationId: string; userId: string | null; comment: string; conversationId?: string | null; snapshot?: string | null; context: Record<string, unknown> }): Promise<{ id: string }> {
            await ready();
            const id = p.id ?? crypto.randomUUID();
            await db.run(
                `INSERT INTO problem_reports (id, organization_id, user_id, comment, conversation_id, snapshot, context_json)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [id, p.organizationId, p.userId, p.comment, p.conversationId ?? null, p.snapshot ?? null, JSON.stringify(p.context)],
            );
            return { id };
        },

        /** The organisation's reports, newest first. */
        async listForOrg(orgId: string, { status, limit = 200 }: { status?: ReportStatus; limit?: number } = {}): Promise<ReportRow[]> {
            await ready();
            const rows = status
                ? await db.getAll(`${SELECT} WHERE r.organization_id = $1 AND r.status = $2 ORDER BY r.created_at DESC LIMIT $3`, [orgId, status, limit])
                : await db.getAll(`${SELECT} WHERE r.organization_id = $1 ORDER BY r.created_at DESC LIMIT $2`, [orgId, limit]);
            return rows.map(toReport);
        },

        /** One report of the organisation with its stored snapshot value, or null (another organisation's id included). */
        async getForOrg(orgId: string, id: string): Promise<(ReportRow & { snapshot: string | null }) | null> {
            await ready();
            const row = await db.getOne(`${SELECT} WHERE r.organization_id = $1 AND r.id = $2`, [orgId, id]);
            return row ? { ...toReport(row), snapshot: (row.snapshot as string | null) ?? null } : null;
        },

        /** Move a report of the organisation to `status`; null when the organisation has no such report. */
        async setStatus(orgId: string, id: string, status: ReportStatus): Promise<ReportRow | null> {
            await ready();
            await db.run(
                `UPDATE problem_reports SET status = $3, updated_at = NOW(),
                        solved_at = CASE WHEN $3 = 'solved' THEN COALESCE(solved_at, NOW()) ELSE NULL END
                 WHERE organization_id = $1 AND id = $2`,
                [orgId, id, status],
            );
            const row = await db.getOne(`${SELECT} WHERE r.organization_id = $1 AND r.id = $2`, [orgId, id]);
            return row ? toReport(row) : null;
        },

        /** Remove the attached conversations of reports made before `cutoff`; returns how many were removed. */
        async dropSnapshotsBefore(cutoff: Date): Promise<number> {
            await ready();
            const rows = await db.getAll(
                'UPDATE problem_reports SET snapshot = NULL WHERE snapshot IS NOT NULL AND created_at < $1 RETURNING id',
                [cutoff.toISOString()],
            );
            return rows.length;
        },

        /** The active administrators of the organisation (user ids), capped. */
        async orgAdminIds(orgId: string, cap = 25): Promise<string[]> {
            await ready();
            const rows = await db.getAll(
                `SELECT id FROM users WHERE "organizationId" = $1 AND COALESCE(status, 'active') = 'active'
                   AND (role = 'admin' OR "orgRole" IN ('org_admin', 'admin')) ORDER BY id LIMIT $2`,
                [orgId, cap],
            );
            return rows.map((r) => String(r.id));
        },
    };
}

export type ProblemReportStore = ReturnType<typeof makeProblemReportStore>;
type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };

/** The schema init (ledgered, memoised); storeModules.js starts it at boot. */
export const initDB: () => Promise<void> = (nodeRequire('./lib/storeInit.js') as StoreInit).makeStoreInit('ProblemReportStore', async () => {
    const db = nodeRequire('../db.js') as { exec: (sql: string) => Promise<unknown> };
    for (const sql of PROBLEM_REPORT_DDL) await db.exec(sql);
});

let defaultStore: ProblemReportStore | null = null;

/** The store on the server's pool. */
export function problemReports(): ProblemReportStore {
    if (!defaultStore) defaultStore = makeProblemReportStore({ ready: initDB });
    return defaultStore;
}
