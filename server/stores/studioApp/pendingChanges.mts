/**
 * stores/studioApp/pendingChanges.mts: a builder's change that only the owner may make, waiting
 * for the owner (studio_app_pending_changes, DDL in ./platformSchema.mts; the reasons come from
 * appStudio/ownerOnlyChanges.mts).
 *
 *   holdChange     keep one part as the builder wanted it, with the revision it started from; the
 *                  waiting change the caller folded the save into (appStudio/heldMerge.mts) is
 *                  renewed, not doubled, and any other is left as it is; `updatedAt` says when
 *   pendingOf      the builder's pending change of one part on one stored revision, if there is one
 *   listChanges    the app's changes, the one changed last first (by status)
 *   getChange      one change of this app
 *   decideChange   mark a pending change confirmed or rejected (false when it was not pending, or,
 *                  given the time it was read, when the builder added to it since);
 *                  `withdrawn` when the builder's own later save took back what made it wait
 *
 * Every query is keyed by an app id the caller has ALREADY authorised. Plain TypeScript that
 * imports nothing: the database arrives as `db`, the init as `ready`.
 */

import { randomUUID } from 'node:crypto';

export interface Queryable {
    query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export type ChangeTarget = 'definition' | 'data_model';
export type ChangeStatus = 'pending' | 'confirmed' | 'rejected' | 'withdrawn';
/** A reason as a sentence by key with values, for the editor to show in the person's language. */
export type ReasonMsg = { key: string; values?: Record<string, unknown> };
/** A reason as it is held: its English text and, where it has one, its sentence by key. */
export type HeldReason = string | { text: string; msg?: ReasonMsg };
export type PendingChange = {
    id: string; appId: string; target: ChangeTarget; part: string; baseRevision: number; content: unknown;
    /** The reasons in English; `reasonMsgs` the same reasons by key (null where a reason has no key). */
    reasons: string[]; reasonMsgs: Array<ReasonMsg | null>; status: ChangeStatus; createdBy: string | null; decidedBy: string | null;
    createdAt: string | null; decidedAt: string | null;
    /** When the builder last added to it (equal to createdAt until a later save folded into it). */
    updatedAt: string | null;
};
/** `into`: the id of the builder's waiting change this save was folded into, renewed instead of held anew. */
export type HoldInput = { appId: string; target: ChangeTarget; part: string; baseRevision: number; content: unknown; reasons: HeldReason[]; createdBy: string; into?: string };

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (typeof v === 'string' ? v : null));
const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const parsed = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v);
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const reasonText = (r: unknown): string => (isObj(r) ? String(r.text ?? '') : String(r));
const reasonMsg = (r: unknown): ReasonMsg | null => (isObj(r) && isObj(r.msg) && typeof r.msg.key === 'string' ? r.msg as ReasonMsg : null);

function toChange(r: Record<string, unknown>): PendingChange {
    const stored = parsed(r.reasons);
    const reasons = Array.isArray(stored) ? stored : [];
    return {
        id: String(r.id), appId: String(r.app_id), target: r.target === 'data_model' ? 'data_model' : 'definition',
        part: String(r.part), baseRevision: Number(r.base_revision ?? 0), content: parsed(r.content) ?? null,
        reasons: reasons.map(reasonText), reasonMsgs: reasons.map(reasonMsg),
        status: (['confirmed', 'rejected', 'withdrawn'].includes(String(r.status)) ? r.status : 'pending') as ChangeStatus,
        createdBy: text(r.created_by), decidedBy: text(r.decided_by), createdAt: iso(r.created_at), decidedAt: iso(r.decided_at),
        updatedAt: iso(r.updated_at) ?? iso(r.created_at),
    };
}

const COLUMNS = 'id, app_id, target, part, base_revision, content, reasons, status, created_by, decided_by, created_at, decided_at, updated_at';

export function makePendingChangeStore(db: Queryable, opts: { ready?: () => Promise<unknown> } = {}) {
    const ready = opts.ready ?? (async () => undefined);

    /**
     * Hold a part for the owner. With `into` (the builder's waiting change of the part that this save
     * was folded into, appStudio/heldMerge.mts) that change is renewed: the folded content, its
     * reasons and the time, so an autosave while they keep editing a held part adds no card.
     * Without it, or when that change was decided meanwhile, the save is held as a change of its
     * own, next to any other that waits: nothing the builder did is overwritten unseen.
     * `renewed` says which of the two happened.
     */
    async function holdChange(input: HoldInput): Promise<PendingChange & { renewed: boolean }> {
        await ready();
        const again = input.into ? await db.query(
            `UPDATE studio_app_pending_changes SET content = $3::jsonb, reasons = $4::jsonb, updated_at = NOW()
              WHERE app_id = $1 AND id = $2 AND status = 'pending'
              RETURNING ${COLUMNS}`,
            [input.appId, input.into, JSON.stringify(input.content ?? null), JSON.stringify(input.reasons)]) : null;
        if (again?.rows[0]) return { ...toChange(again.rows[0]), renewed: true };
        const { rows } = await db.query(
            `INSERT INTO studio_app_pending_changes (id, app_id, target, part, base_revision, content, reasons, created_by, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, NOW()) RETURNING ${COLUMNS}`,
            [`apc_${randomUUID()}`, input.appId, input.target, input.part, input.baseRevision,
                JSON.stringify(input.content ?? null), JSON.stringify(input.reasons), input.createdBy]);
        return { ...toChange(rows[0]), renewed: false };
    }

    /** The builder's pending change of one part made on this stored revision: the one a new save on that revision adds to. */
    async function pendingOf(appId: string, target: ChangeTarget, part: string, createdBy: string, baseRevision: number): Promise<PendingChange | null> {
        await ready();
        const { rows } = await db.query(
            `SELECT ${COLUMNS} FROM studio_app_pending_changes
              WHERE app_id = $1 AND target = $2 AND part = $3 AND created_by = $4 AND status = 'pending' AND base_revision = $5
              ORDER BY created_at DESC, id LIMIT 1`, [appId, target, part, createdBy, baseRevision]);
        return rows[0] ? toChange(rows[0]) : null;
    }

    async function listChanges(appId: string, status: ChangeStatus | null = 'pending'): Promise<PendingChange[]> {
        await ready();
        const order = 'ORDER BY COALESCE(updated_at, created_at) DESC, id LIMIT 200';
        const { rows } = status
            ? await db.query(`SELECT ${COLUMNS} FROM studio_app_pending_changes WHERE app_id = $1 AND status = $2 ${order}`, [appId, status])
            : await db.query(`SELECT ${COLUMNS} FROM studio_app_pending_changes WHERE app_id = $1 ${order}`, [appId]);
        return rows.map(toChange);
    }

    async function getChange(appId: string, id: string): Promise<PendingChange | null> {
        await ready();
        const { rows } = await db.query(`SELECT ${COLUMNS} FROM studio_app_pending_changes WHERE app_id = $1 AND id = $2`, [appId, id]);
        return rows[0] ? toChange(rows[0]) : null;
    }

    /**
     * Decide a pending change. With `seenAt` (its `updatedAt` as the decider read it) only while it is
     * still that change: a later save the builder added to it in between leaves it pending (false).
     */
    async function decideChange(appId: string, id: string, status: 'confirmed' | 'rejected' | 'withdrawn', decidedBy: string, seenAt: string | null = null): Promise<boolean> {
        await ready();
        const r = seenAt
            ? await db.query(
                `UPDATE studio_app_pending_changes SET status = $3, decided_by = $4, decided_at = NOW()
                  WHERE app_id = $1 AND id = $2 AND status = 'pending'
                    AND date_trunc('milliseconds', COALESCE(updated_at, created_at)) = $5::timestamptz`, [appId, id, status, decidedBy, seenAt])
            : await db.query(
                `UPDATE studio_app_pending_changes SET status = $3, decided_by = $4, decided_at = NOW()
                  WHERE app_id = $1 AND id = $2 AND status = 'pending'`, [appId, id, status, decidedBy]);
        return (r.rowCount ?? 0) > 0;
    }

    return { holdChange, pendingOf, listChanges, getChange, decideChange };
}

export type PendingChangeStore = ReturnType<typeof makePendingChangeStore>;
