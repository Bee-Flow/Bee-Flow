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
const { checkShareRevision } = require('../../shared/automation/shareRevision.mts');
const { HttpError } = require('../../shared/httpErrors');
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

    /**
     * Omit viewer only for a full sharing list or revision comparison.
     * A role lookup needs just this person's direct and group grants.
     * @param {Pick<typeof db, 'query'>} q
     * @param {string} automationId
     * @param {{userId: string, groupIds: string[]}} [viewer]
     */
    async function readShares(q, automationId, viewer) {
        const scope = viewer ? `AND ((principal_type = 'user' AND principal_id = $2)
                    OR (principal_type = 'group' AND principal_id = ANY($3::text[])))` : '';
        const r = await q.query(
            `SELECT * FROM automation_shares WHERE automation_id = $1 ${scope} ORDER BY created_at ASC, id ASC`,
            viewer ? [automationId, viewer.userId, viewer.groupIds] : [automationId],
        );
        return r.rows.map(rowToShare).filter(s => s !== null);
    }

    /**
     * @param {string} automationId
     * @param {{userId: string, groupIds: string[]}} [viewer]
     */
    async function listSharesForAutomation(automationId, viewer) {
        await ready();
        return readShares(db, automationId, viewer);
    }

    /**
     * The parent row is always there, even when the current access list
     * is empty. Lock it before comparing grants or replacing an entire list.
     * @param {Pick<typeof db, 'query'>} q
     * @param {string} automationId
     * @param {string} [expected]
     */
    async function lockShares(q, automationId, expected) {
        const { rows } = await q.query(
            `SELECT id, user_id, organization_id FROM automations WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [automationId]);
        const a = rows[0];
        if (!a) throw new HttpError(404, 'not_found', 'Automation not found.');
        if (expected !== undefined) {
            checkShareRevision({ id: a.id, userId: a.user_id, organizationId: a.organization_id }, await readShares(q, automationId), expected);
        }
    }

    /**
     * Replace the whole list under the lock. Insert the additions in one
     * round trip, preserving the IDs and timestamps of existing grants.
     * @param {string} automationId
     * @param {Array<{ principalType: 'user'|'group', principalId: string, role: 'run'|'view'|'edit' }>} shares
     * @param {string|null} byUserId
     * @param {string} [expectedRevision]
     */
    async function replaceSharesForAutomation(automationId, shares, byUserId = null, expectedRevision) {
        await ready();
        return db.tx(async (q) => {
            await lockShares(q, automationId, expectedRevision);
            const keep = shares.map(s => `${s.principalType}:${s.principalId}`);
            await q.query(
                `DELETE FROM automation_shares
                  WHERE automation_id = $1
                    AND NOT ((principal_type || ':' || principal_id) = ANY($2::text[]))`,
                [automationId, keep],
            );
            if (shares.length) {
                await q.query(
                    `INSERT INTO automation_shares (id, automation_id, principal_type, principal_id, role, created_by, created_at)
                     SELECT s->>'id', $1, s->>'principalType', s->>'principalId', s->>'role', $2,
                            statement_timestamp() + n * interval '1 microsecond'
                       FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS additions(s, n)
                     ON CONFLICT (automation_id, principal_type, principal_id) DO UPDATE SET role = EXCLUDED.role
                         WHERE automation_shares.role IS DISTINCT FROM EXCLUDED.role`,
                    [automationId, byUserId, JSON.stringify(shares.map(s => ({ ...s, id: crypto.randomUUID() })))],
                );
            }
            return readShares(q, automationId);
        });
    }

    /** Group labels for this tenant only, without fetching anyone's permissions.
     * @param {string} orgId
     * @param {string[] | null} [ids]
     * @returns {Promise<Array<{id: string, name: string, organizationId: string}>>}
     */
    async function automationGroups(orgId, ids = null) {
        if (!orgId || ids?.length === 0) return [];
        await ready();
        const { rows } = await db.query(
            `SELECT id, name, "organizationId" FROM groups WHERE "organizationId" = $1
                AND ($2::text[] IS NULL OR id = ANY($2)) ORDER BY LOWER(name), id`, [orgId, ids]);
        return rows;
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
     * @param {{ fromUserId: string, toUserId: string, byUserId?: string|null, expectedSharesRevision?: string }} who
     */
    async function transferAutomationOwner(automationId, { fromUserId, toUserId, byUserId = null, expectedSharesRevision }) {
        await ready();
        const moved = await db.tx(async (q) => {
            if (expectedSharesRevision) await lockShares(q, automationId, expectedSharesRevision);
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
        automationGroups,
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
    automationGroups: defaultStore.automationGroups,
    listSharesForAutomation: defaultStore.listSharesForAutomation,
    replaceSharesForAutomation: defaultStore.replaceSharesForAutomation,
    listAutomationsSharedWithUser: defaultStore.listAutomationsSharedWithUser,
    countGroupMembers: defaultStore.countGroupMembers,
    transferAutomationOwner: defaultStore.transferAutomationOwner,
};
