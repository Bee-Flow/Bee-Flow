/**
 * Organisation roles: who holds which ADDITIONAL role (org_role_assignments). Part of stores/orgRoleStore.mts, which
 * binds these to a database; import from there.
 */

import type { Client, OrgRoleDb, RoleAssignment, RoleUsage, SubjectRolesInput } from './orgRoleShared.mts';
import { OrgRoleStoreError, hasInvitations, isCustomRoleId, num, roleIdList, str, strOrNull } from './orgRoleShared.mts';

export async function setSubjectRolesIn(db: OrgRoleDb, input: SubjectRolesInput): Promise<{ added: string[]; removed: string[] }> {
    const { orgId } = input;
    const userId = input.userId || null;
    const groupId = input.groupId || null;
    if (!orgId || (userId ? 1 : 0) + (groupId ? 1 : 0) !== 1) {
        throw new OrgRoleStoreError('invalid_subject', 'Name exactly one user or one group.');
    }
    const wanted = roleIdList(input.roleIds);
    return db.withTransaction(async (client) => {
        const subject = userId
            ? (await client.query('SELECT "organizationId" AS org FROM users WHERE id = $1 FOR SHARE', [userId])).rows[0]
            : (await client.query('SELECT "organizationId" AS org FROM groups WHERE id = $1 FOR SHARE', [groupId])).rows[0];
        if (!subject || str(subject.org) !== orgId) {
            throw new OrgRoleStoreError('subject_not_in_org', 'That user or group is not in this organisation.');
        }
        const custom = wanted.filter(isCustomRoleId);
        if (custom.length) {
            const { rows } = await client.query(
                'SELECT id FROM org_custom_roles WHERE org_id = $1 AND id = ANY($2::text[]) ORDER BY id FOR SHARE', [orgId, custom]);
            const found = new Set(rows.map((r) => str(r.id)));
            const missing = custom.filter((id) => !found.has(id));
            if (missing.length) throw new OrgRoleStoreError('unknown_role', `Unknown role: ${missing.join(', ')}`);
        }
        const column = userId ? 'user_id' : 'group_id';
        const subjectId = userId || groupId;
        const current = (await client.query(
            `SELECT role_id FROM org_role_assignments WHERE org_id = $1 AND ${column} = $2 FOR UPDATE`, [orgId, subjectId])).rows.map((r) => str(r.role_id));
        const removed = current.filter((id) => !wanted.includes(id));
        const added = wanted.filter((id) => !current.includes(id));
        if (removed.length) {
            await client.query(`DELETE FROM org_role_assignments WHERE org_id = $1 AND ${column} = $2 AND role_id = ANY($3::text[])`,
                [orgId, subjectId, removed]);
        }
        for (const roleId of added) {
            await client.query(`INSERT INTO org_role_assignments (org_id, role_id, ${column}, created_by) VALUES ($1, $2, $3, $4)`,
                [orgId, roleId, subjectId, strOrNull(input.by)]);
        }
        return { added, removed };
    });
}

/**
 * Every assignment of the user (`userId`) and of the groups `groupIds`, in any organisation: the resolver
 * (auth/permissionGrants.mts) decides which of them hold.
 */
export async function assignmentsForIn(db: OrgRoleDb, userId: string | null | undefined, groupIds: readonly unknown[] = []): Promise<RoleAssignment[]> {
    const gids = (Array.isArray(groupIds) ? groupIds : []).filter((g): g is string => typeof g === 'string' && g !== '');
    if (!userId && !gids.length) return [];
    const { rows } = await db.run(
        `SELECT org_id, role_id, user_id, group_id FROM org_role_assignments
          WHERE ($1::text IS NOT NULL AND user_id = $1) OR group_id = ANY($2::text[])
          ORDER BY created_at, role_id`, [userId || null, gids]);
    return rows.map((r) => ({ orgId: str(r.org_id), roleId: str(r.role_id), userId: strOrNull(r.user_id), groupId: strOrNull(r.group_id) }));
}

/** The additional roles per user and per group of `orgId`. */
export async function assignmentsOfOrgIn(db: OrgRoleDb, orgId: string): Promise<{ users: Record<string, string[]>; groups: Record<string, string[]> }> {
    const users: Record<string, string[]> = {};
    const groups: Record<string, string[]> = {};
    if (!orgId) return { users, groups };
    const { rows } = await db.run(
        'SELECT role_id, user_id, group_id FROM org_role_assignments WHERE org_id = $1 ORDER BY created_at, role_id', [orgId]);
    for (const r of rows) {
        const into = r.user_id ? users : groups;
        const key = str(r.user_id || r.group_id);
        (into[key] ||= []).push(str(r.role_id));
    }
    return { users, groups };
}

/**
 * Per role id (built-in and custom) who holds it in `orgId`: main role of users and groups of that organisation,
 * additional role of users and groups, pending unexpired invitations. Roles nobody holds are absent. The legacy
 * main role 'admin' counts as 'org_admin'.
 */
export async function usageCountsIn(db: OrgRoleDb, orgId: string): Promise<Record<string, RoleUsage>> {
    const out: Record<string, RoleUsage> = {};
    if (!orgId) return out;
    const bump = (roleId: unknown, key: keyof RoleUsage, n: unknown) => {
        let id = str(roleId);
        if (!id || !num(n)) return;
        if (id === 'admin') id = 'org_admin';
        const u = (out[id] ||= { mainUsers: 0, mainGroups: 0, extraUsers: 0, extraGroups: 0, invitations: 0 });
        u[key] += num(n);
    };
    for (const r of (await db.run(
        `SELECT "orgRole" AS role_id, COUNT(*) AS n FROM users WHERE "organizationId" = $1 AND COALESCE("orgRole", '') <> '' GROUP BY 1`, [orgId])).rows) bump(r.role_id, 'mainUsers', r.n);
    for (const r of (await db.run(
        `SELECT "orgRole" AS role_id, COUNT(*) AS n FROM groups WHERE "organizationId" = $1 AND COALESCE("orgRole", '') <> '' GROUP BY 1`, [orgId])).rows) bump(r.role_id, 'mainGroups', r.n);
    for (const r of (await db.run(
        `SELECT a.role_id, COUNT(u.id) AS users, COUNT(g.id) AS groups FROM org_role_assignments a
           LEFT JOIN users u ON u.id = a.user_id AND u."organizationId" = a.org_id
           LEFT JOIN groups g ON g.id = a.group_id AND g."organizationId" = a.org_id
          WHERE a.org_id = $1 GROUP BY 1`, [orgId])).rows) {
        bump(r.role_id, 'extraUsers', r.users);
        bump(r.role_id, 'extraGroups', r.groups);
    }
    if (await hasInvitations({ query: db.run })) {
        for (const r of (await db.run(
            `SELECT role AS role_id, COUNT(*) AS n FROM invitations
              WHERE organization_id = $1 AND status = 'pending' AND expires_at > NOW() GROUP BY 1`, [orgId])).rows) bump(r.role_id, 'invitations', r.n);
    }
    return out;
}

/** Drop the user's additional roles in every organisation other than `keepOrgId` (all of them without one). */
export async function dropForeignAssignmentsIn(db: OrgRoleDb, userId: string, keepOrgId: string | null | undefined): Promise<number> {
    if (!userId) return 0;
    const { rowCount } = keepOrgId
        ? await db.run('DELETE FROM org_role_assignments WHERE user_id = $1 AND org_id <> $2', [userId, keepOrgId])
        : await db.run('DELETE FROM org_role_assignments WHERE user_id = $1', [userId]);
    return rowCount || 0;
}

/** Drop the group's additional roles in every organisation other than `keepOrgId` (all of them without one). */
export async function dropForeignGroupAssignmentsIn(db: OrgRoleDb, groupId: string, keepOrgId: string | null | undefined): Promise<number> {
    if (!groupId) return 0;
    const { rowCount } = keepOrgId
        ? await db.run('DELETE FROM org_role_assignments WHERE group_id = $1 AND org_id <> $2', [groupId, keepOrgId])
        : await db.run('DELETE FROM org_role_assignments WHERE group_id = $1', [groupId]);
    return rowCount || 0;
}
