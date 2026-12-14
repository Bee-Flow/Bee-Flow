// @typecheck strict
/**
 * automation_shares — who an automation is shared with, and in which role
 * (Studio → Automations handoff 5). The table comes from
 * migrations/automation-handoff5-2026-09.js; the rules about what a role
 * allows live in automation/access.js, not here.
 *
 * Built by a factory over a `{ query, tx }` handle, like lifecycle.js, so the
 * pg test can run it against PGlite without mocking the module system.
 */

'use strict';

const crypto = require('crypto');
const { AUTOMATION_SELECT, librarySelect, makeStageLookup } = require('./lifecycle');
const { PERSON_FACING_SQL } = require('./personFacing.mts');

const ROLE_RANK_SQL = `CASE s.role WHEN 'edit' THEN 3 WHEN 'view' THEN 2 WHEN 'run' THEN 1 ELSE 0 END`;
/** @type {Record<string, string>} */
const RANK_ROLE = { 3: 'edit', 2: 'view', 1: 'run' };

/** @param {DbRow.AutomationShares | null} r */
function rowToShare(r) {
    if (!r) return null;
    return {
        id: r.id,
        automationId: r.automation_id,
        principalType: r.principal_type,
        principalId: r.principal_id,
        role: r.role,
        createdBy: r.created_by ?? null,
        createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    };
}

/**
 * @param {{
 *   query: (sql: string, params?: any[]) => Promise<{ rows: any[], rowCount?: number | null }>,
 *   tx: <T>(fn: (q: { query: (sql: string, params?: any[]) => Promise<{ rows: any[] }> }) => Promise<T>) => Promise<T>,
 * }} db
 * @param {{ ready?: () => Promise<void>, managedParts?: { assertManagedWrite: Function }|null }} [opts]
 *        `managedParts`: the managed-write guard (a test's own instance; the app's default otherwise)
 */
function makeSharesStore(db, { ready = async () => {}, managedParts = null } = {}) {
    const { rowToAutomation } = require('./rowMappers');
    const guard = () => managedParts || require('../managedPartsDefault');
    const stageOf = makeStageLookup();

    /** Every share of one automation, oldest first. */
    /** @param {string} automationId */
    async function listSharesForAutomation(automationId) {
        await ready();
        const r = await db.query(
            `SELECT * FROM automation_shares WHERE automation_id = $1 ORDER BY created_at ASC, id ASC`,
            [automationId],
        );
        return r.rows.map(rowToShare);
    }

    /**
     * Replace the whole share list of one automation in one transaction. The
     * route has validated every principal; this writes what it is given.
     * A share that stays the same keeps its row (and its created_at/by).
     *
     * @param {string} automationId
     * @param {Array<{ principalType: 'user'|'group', principalId: string, role: 'run'|'view'|'edit' }>} shares
     * @param {string|null} byUserId
     */
    async function replaceSharesForAutomation(automationId, shares, byUserId = null) {
        await ready();
        await db.tx(async (q) => {
            const keep = shares.map(s => `${s.principalType}:${s.principalId}`);
            await q.query(
                `DELETE FROM automation_shares
                  WHERE automation_id = $1
                    AND NOT ((principal_type || ':' || principal_id) = ANY($2::text[]))`,
                [automationId, keep],
            );
            for (const s of shares) {
                await q.query(
                    // clock_timestamp(), not the column default NOW(): NOW() is
                    // the transaction's start, so every row of one save would
                    // share it and "oldest first" would fall back to random ids.
                    `INSERT INTO automation_shares (id, automation_id, principal_type, principal_id, role, created_by, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp())
                     ON CONFLICT (automation_id, principal_type, principal_id) DO UPDATE SET role = EXCLUDED.role`,
                    [crypto.randomUUID(), automationId, s.principalType, s.principalId, s.role, byUserId],
                );
            }
        });
        return listSharesForAutomation(automationId);
    }

    /**
     * The automations shared with one person — directly or through one of their
     * groups — in their own organisation, not in the trash, not their own.
     * Each row is an automation plus `myRole` (the strongest matching share)
     * and `owner: { userId, name }`.
     *
     * @param {string} userId
     * @param {{ orgId?: string|null, groupIds?: string[] }} [opts]
     */
    async function listAutomationsSharedWithUser(userId, { orgId, groupIds = [] } = {}) {
        await ready();
        if (!userId || !orgId) return [];
        const r = await db.query(
            `SELECT base.*, sr.rank AS share_rank, sr.has_run AS share_has_run,
                    COALESCE(NULLIF(o."displayName", ''), o.username) AS owner_name
               FROM (${librarySelect({ shared: true })}
                      WHERE a.deleted_at IS NULL
                        AND COALESCE(a.kind, 'automation') = 'automation'
                        AND ${PERSON_FACING_SQL}
                        AND a.user_id <> $1) base
               JOIN (SELECT s.automation_id, MAX(${ROLE_RANK_SQL}) AS rank,
                            BOOL_OR(s.role = 'run') AS has_run
                       FROM automation_shares s
                      WHERE (s.principal_type = 'user' AND s.principal_id = $1)
                         OR (s.principal_type = 'group' AND s.principal_id = ANY($2::text[]))
                      GROUP BY s.automation_id) sr ON sr.automation_id = base.id
               LEFT JOIN users o ON o.id = base.user_id
              WHERE COALESCE(base.organization_id, o."organizationId") = $3
              ORDER BY base.updated_at DESC`,
            [userId, groupIds, orgId],
        );
        // Assigned onto the mapped row, not spread: a spread drops the row's
        // non-enumerable live copy (rowMappers.js), and a run-only caller's
        // list row shows the triggers of the LIVE definition (access.js).
        return r.rows.map((row) => {
            // The list row carries two extra fields the mapped row type lacks.
            const a = /** @type {ReturnType<typeof rowToAutomation> & { myRole?: string | null, runShare?: boolean, owner?: { userId: string, name: string | null } }} */ (rowToAutomation(row));
            a.myRole = RANK_ROLE[row.share_rank] || null;
            // A view share beside a run share still starts runs (access.js roleFor).
            if (a.myRole === 'view' && row.share_has_run) a.runShare = true;
            a.owner = { userId: row.user_id, name: row.owner_name || null };
            return a;
        }).filter(a => a.myRole);
    }

    /**
     * How many active members of `orgId` belong to each group. A `users.groups`
     * value that is not a JSON array counts as no groups. Returns a Map.
     *
     * @param {string} orgId
     * @param {string[]} groupIds
     */
    async function countGroupMembers(orgId, groupIds) {
        await ready();
        const out = new Map();
        if (!orgId || !groupIds?.length) return out;
        const r = await db.query(
            `SELECT g.gid, COUNT(*)::int AS n
               FROM users u
              CROSS JOIN LATERAL jsonb_array_elements_text(
                    CASE WHEN u.groups IS NOT NULL AND u.groups::text ~ '^\\s*\\[.*\\]\\s*$'
                         THEN u.groups::jsonb ELSE '[]'::jsonb END) AS g(gid)
              WHERE u."organizationId" = $1
                AND COALESCE(u.status, 'active') = 'active'
                AND g.gid = ANY($2::text[])
              GROUP BY g.gid`,
            [orgId, groupIds],
        );
        for (const row of r.rows) out.set(row.gid, Number(row.n) || 0);
        return out;
    }

    /**
     * Hand an automation to someone else. One transaction:
     *   - automations.user_id becomes the new owner (runs execute as them);
     *   - the new owner's own user share goes (they own it now);
     *   - the previous owner keeps `edit`, so they are not locked out of work
     *     they built. The new owner can take that away like any other share.
     *
     * Answers null when the automation is gone, trashed, or no longer owned by
     * `fromUserId` (a concurrent transfer won).
     *
     * An automation of a Solution stage runs as the stage's run-as user, so its
     * ownership never moves by hand: 409 managed_part, whatever capability
     * (ownership is on no allow-list, and no capability is passed).
     *
     * @param {string} automationId
     * @param {{ fromUserId: string, toUserId: string, byUserId?: string|null }} who
     */
    async function transferAutomationOwner(automationId, { fromUserId, toUserId, byUserId = null }) {
        await ready();
        const moved = await db.tx(async (q) => {
            const cur = await stageOf(q, automationId, { forUpdate: true });
            if (cur) {
                await guard().assertManagedWrite({
                    kind: 'automation', projectId: cur.project_id ?? null, changedKeys: ['ownerId'], client: q,
                });
            }
            const upd = await q.query(
                `UPDATE automations SET user_id = $2, updated_at = NOW()
                  WHERE id = $1 AND user_id = $3 AND deleted_at IS NULL
                  RETURNING id`,
                [automationId, toUserId, fromUserId],
            );
            if (!upd.rows.length) return false;
            await q.query(
                `DELETE FROM automation_shares
                  WHERE automation_id = $1 AND principal_type = 'user' AND principal_id = $2`,
                [automationId, toUserId],
            );
            await q.query(
                `INSERT INTO automation_shares (id, automation_id, principal_type, principal_id, role, created_by)
                 VALUES ($1, $2, 'user', $3, 'edit', $4)
                 ON CONFLICT (automation_id, principal_type, principal_id) DO UPDATE SET role = 'edit'`,
                [crypto.randomUUID(), automationId, fromUserId, byUserId],
            );
            return true;
        });
        if (!moved) return null;
        const r = await db.query(`${AUTOMATION_SELECT} WHERE a.id = $1 AND a.deleted_at IS NULL`, [automationId]);
        return rowToAutomation(r.rows[0] || null);
    }

    return {
        listSharesForAutomation,
        replaceSharesForAutomation,
        listAutomationsSharedWithUser,
        countGroupMembers,
        transferAutomationOwner,
    };
}

// The instance the app uses: the pool, behind the store's schema init.
const { initDB, pool, withTransaction } = require('./core');
const defaultStore = makeSharesStore({
    query: (sql, params) => pool.query(sql, params),
    async tx(fn) {
        return withTransaction(async (client) => {
            const out = await fn({ query: (sql, params) => client.query(sql, params) });
            return out;
        });
    },
}, { ready: initDB });

module.exports = {
    makeSharesStore,
    rowToShare,
    listSharesForAutomation: defaultStore.listSharesForAutomation,
    replaceSharesForAutomation: defaultStore.replaceSharesForAutomation,
    listAutomationsSharedWithUser: defaultStore.listAutomationsSharedWithUser,
    countGroupMembers: defaultStore.countGroupMembers,
    transferAutomationOwner: defaultStore.transferAutomationOwner,
};
