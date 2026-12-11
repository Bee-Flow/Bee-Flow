/**
 * Organisation roles: the custom roles an organisation defines (org_custom_roles) and the additional roles a user or a
 * group holds in one organisation (org_role_assignments). The tables are created by stores/user/schemaMigrations.js
 * ORG_ROLE_DDL; what a role grants is resolved by auth/orgRoleCatalog.mts.
 *
 * The main role stays in users."orgRole" / groups."orgRole" (one value, built-in or custom). This store reads that
 * column only to count who holds a role.
 *
 * Built-in role ids are not this store's business: setSubjectRoles verifies (and locks) the custom ids it is given and
 * stores every other id as it is. The caller checks a built-in id first (orgRoleCatalog isAssignableExtraRole).
 *
 * Two writes race on purpose-built locks:
 *   - deleteCustomRole takes the role row FOR UPDATE, then counts who holds it, then deletes;
 *   - setSubjectRoles takes the custom roles it assigns FOR SHARE before it inserts.
 * So an assignment committed first blocks the delete, and a delete committed first makes the assignment fail with
 * `unknown_role`. A MAIN role written in users/groups is not locked here: a custom main role whose definition is gone
 * resolves to nothing (orgRoleCatalog fails closed).
 *
 * The default instance (the named exports at the bottom) drops the permission caches after a write: a definition or a
 * group's roles change what many people hold (invalidate everything), one user's roles only theirs.
 *
 * This file holds the role definitions and the public surface; the assignments live in ./orgRoleAssignments.mts, the
 * shared types and helpers in ./orgRoleShared.mts. Import from here.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import type {
    Client, CreateRoleInput, CustomRole, DeleteResult, Named, OrgRoleDb, Row, RoleUsage, SubjectRolesInput, UpdateRolePatch,
} from './orgRoleShared.mts';
import { BLOCKED_NAMES_MAX, OrgRoleStoreError, isCustomRoleId, pendingInvitations, str, strOrNull, time } from './orgRoleShared.mts';
import {
    assignmentsForIn, assignmentsOfOrgIn, dropForeignAssignmentsIn, dropForeignGroupAssignmentsIn, setSubjectRolesIn, usageCountsIn,
} from './orgRoleAssignments.mts';

export type {
    Client, CreateRoleInput, CustomRole, DeleteResult, Named, OrgRoleDb, OrgRoleErrorCode, QueryResult, RoleAssignment, RoleUsage, Row,
    SubjectRolesInput, UpdateRolePatch,
} from './orgRoleShared.mts';
export { BLOCKED_NAMES_MAX, OrgRoleStoreError, isCustomRoleId } from './orgRoleShared.mts';

const nodeRequire = createRequire(import.meta.url);

function parsePermissions(v: unknown): string[] {
    let list: unknown = v;
    if (typeof v === 'string') {
        try { list = JSON.parse(v); } catch { list = []; }
    }
    return Array.isArray(list) ? [...new Set(list.filter((p): p is string => typeof p === 'string' && p !== ''))] : [];
}

function rowToRole(r: Row): CustomRole {
    return {
        id: str(r.id),
        orgId: str(r.org_id),
        label: str(r.label),
        description: str(r.description),
        permissions: parsePermissions(r.permissions),
        copiedFrom: strOrNull(r.copied_from),
        createdBy: strOrNull(r.created_by),
        createdAt: time(r.created_at),
        updatedAt: time(r.updated_at),
    };
}

function cleanLabel(label: unknown): string {
    const text = str(label).trim();
    if (!text) throw new OrgRoleStoreError('invalid_label', 'A role needs a name.');
    return text;
}

function isUniqueViolation(err: unknown): boolean {
    return !!err && typeof err === 'object' && (err as { code?: unknown }).code === '23505';
}

const COLUMNS = 'id, org_id, label, description, permissions, copied_from, created_by, created_at, updated_at';
const NAME_OF_USER = `COALESCE(NULLIF(u."displayName", ''), u.username, u.id)`;

async function listCustomRolesIn(db: OrgRoleDb, orgId: string): Promise<CustomRole[]> {
    if (!orgId) return [];
    const { rows } = await db.run(`SELECT ${COLUMNS} FROM org_custom_roles WHERE org_id = $1 ORDER BY LOWER(label), id`, [orgId]);
    return rows.map(rowToRole);
}

async function getCustomRoleIn(db: OrgRoleDb, orgId: string, roleId: string): Promise<CustomRole | null> {
    if (!orgId || !isCustomRoleId(roleId)) return null;
    const { rows } = await db.run(`SELECT ${COLUMNS} FROM org_custom_roles WHERE id = $1 AND org_id = $2`, [roleId, orgId]);
    return rows[0] ? rowToRole(rows[0]) : null;
}

/** @throws OrgRoleStoreError `label_taken` when the organisation already has a role with this name (any case). */
async function createCustomRoleIn(db: OrgRoleDb, input: CreateRoleInput): Promise<CustomRole> {
    const id = `role_${randomUUID()}`;
    try {
        const { rows } = await db.run(
            `INSERT INTO org_custom_roles (id, org_id, label, description, permissions, copied_from, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNS}`,
            [id, input.orgId, cleanLabel(input.label), str(input.description).trim(),
                JSON.stringify(parsePermissions(input.permissions)), strOrNull(input.copiedFrom), strOrNull(input.createdBy)]);
        return rowToRole(rows[0]);
    } catch (err) {
        if (isUniqueViolation(err)) throw new OrgRoleStoreError('label_taken', 'This organisation already has a role with that name.');
        throw err;
    }
}

/**
 * Change the fields given; the others stay. Null when the role is not a custom role of `orgId`.
 * @throws OrgRoleStoreError `label_taken`
 */
async function updateCustomRoleIn(db: OrgRoleDb, orgId: string, roleId: string, patch: UpdateRolePatch): Promise<CustomRole | null> {
    if (!orgId || !isCustomRoleId(roleId)) return null;
    const sets: string[] = [];
    const params: unknown[] = [roleId, orgId];
    const set = (column: string, value: unknown) => { params.push(value); sets.push(`${column} = $${params.length}`); };
    if (patch.label !== undefined) set('label', cleanLabel(patch.label));
    if (patch.description !== undefined) set('description', str(patch.description).trim());
    if (patch.permissions !== undefined) set('permissions', JSON.stringify(parsePermissions(patch.permissions)));
    if (!sets.length) return getCustomRoleIn(db, orgId, roleId);
    try {
        const { rows } = await db.run(
            `UPDATE org_custom_roles SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1 AND org_id = $2 RETURNING ${COLUMNS}`, params);
        return rows[0] ? rowToRole(rows[0]) : null;
    } catch (err) {
        if (isUniqueViolation(err)) throw new OrgRoleStoreError('label_taken', 'This organisation already has a role with that name.');
        throw err;
    }
}

/** Who holds `roleId` in `orgId`, read on `client` (inside the delete's transaction). */
async function holdersOf(client: Client, orgId: string, roleId: string) {
    const mainUsers = (await client.query(
        `SELECT u.id, ${NAME_OF_USER} AS name FROM users u WHERE u."organizationId" = $1 AND u."orgRole" = $2 ORDER BY 2, 1`,
        [orgId, roleId])).rows;
    const mainGroups = (await client.query(
        `SELECT g.id, g.name FROM groups g WHERE g."organizationId" = $1 AND g."orgRole" = $2 ORDER BY 2, 1`,
        [orgId, roleId])).rows;
    const extraUsers = (await client.query(
        `SELECT u.id, ${NAME_OF_USER} AS name FROM org_role_assignments a JOIN users u ON u.id = a.user_id AND u."organizationId" = a.org_id
          WHERE a.org_id = $1 AND a.role_id = $2 ORDER BY 2, 1`, [orgId, roleId])).rows;
    const extraGroups = (await client.query(
        `SELECT g.id, g.name FROM org_role_assignments a JOIN groups g ON g.id = a.group_id AND g."organizationId" = a.org_id
          WHERE a.org_id = $1 AND a.role_id = $2 ORDER BY 2, 1`, [orgId, roleId])).rows;
    const invitations = await pendingInvitations(client, orgId, roleId);
    return { mainUsers, mainGroups, extraUsers, extraGroups, invitations };
}

/**
 * Delete a custom role of `orgId` unless someone still holds it: a main or additional role of a user or a group of
 * that organisation, or a pending, unexpired invitation. Null when there is no such role.
 */
async function deleteCustomRoleIn(db: OrgRoleDb, orgId: string, roleId: string): Promise<DeleteResult | null> {
    if (!orgId || !isCustomRoleId(roleId)) return null;
    return db.withTransaction(async (client) => {
        const { rows } = await client.query('SELECT id FROM org_custom_roles WHERE id = $1 AND org_id = $2 FOR UPDATE', [roleId, orgId]);
        if (!rows[0]) return null;
        const h = await holdersOf(client, orgId, roleId);
        const counts: RoleUsage = {
            mainUsers: h.mainUsers.length, mainGroups: h.mainGroups.length,
            extraUsers: h.extraUsers.length, extraGroups: h.extraGroups.length, invitations: h.invitations,
        };
        if (counts.mainUsers || counts.mainGroups || counts.extraUsers || counts.extraGroups || counts.invitations) {
            return { blocked: { counts, users: firstNamed([...h.mainUsers, ...h.extraUsers]), groups: firstNamed([...h.mainGroups, ...h.extraGroups]) } };
        }
        await client.query('DELETE FROM org_custom_roles WHERE id = $1 AND org_id = $2', [roleId, orgId]);
        // Rows of people who left the organisation meanwhile grant nothing; they go with the role.
        await client.query('DELETE FROM org_role_assignments WHERE org_id = $1 AND role_id = $2', [orgId, roleId]);
        return { deleted: true as const };
    });
}

/**
 * Replace the additional roles of ONE subject (a user or a group) in `orgId` with `roleIds`. The subject must
 * belong to that organisation (a user's home organisation, a group's organisation), and every custom id must be a
 * custom role of it; both are checked under lock in the same transaction.
 * @throws OrgRoleStoreError `invalid_subject`, `subject_not_in_org`, `unknown_role`
 */

function firstNamed(rows: Row[]): Named[] {
    const seen = new Set<string>();
    const out: Named[] = [];
    for (const r of rows) {
        const id = str(r.id);
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id, name: str(r.name) });
        if (out.length >= BLOCKED_NAMES_MAX) break;
    }
    return out;
}

export function createOrgRoleStore(db: OrgRoleDb) {
    return {
        listCustomRoles: (orgId: string) => listCustomRolesIn(db, orgId),
        getCustomRole: (orgId: string, roleId: string) => getCustomRoleIn(db, orgId, roleId),
        createCustomRole: (input: CreateRoleInput) => createCustomRoleIn(db, input),
        updateCustomRole: (orgId: string, roleId: string, patch: UpdateRolePatch) => updateCustomRoleIn(db, orgId, roleId, patch),
        deleteCustomRole: (orgId: string, roleId: string) => deleteCustomRoleIn(db, orgId, roleId),
        setSubjectRoles: (input: SubjectRolesInput) => setSubjectRolesIn(db, input),
        assignmentsFor: (userId: string | null | undefined, groupIds?: readonly unknown[]) => assignmentsForIn(db, userId, groupIds),
        assignmentsOfOrg: (orgId: string) => assignmentsOfOrgIn(db, orgId),
        usageCounts: (orgId: string) => usageCountsIn(db, orgId),
        dropForeignAssignments: (userId: string, keepOrgId: string | null | undefined) => dropForeignAssignmentsIn(db, userId, keepOrgId),
        dropForeignGroupAssignments: (groupId: string, keepOrgId: string | null | undefined) => dropForeignGroupAssignmentsIn(db, groupId, keepOrgId),
    };
}

export type OrgRoleStore = ReturnType<typeof createOrgRoleStore>;

// ── The default instance, on the server's pool ──────────────────────────────

let instance: OrgRoleStore | null = null;
const current = (): OrgRoleStore => (instance ||= createOrgRoleStore(nodeRequire('../db') as OrgRoleDb));

type PermissionCache = { invalidateAllPermissionCaches: () => Promise<void>; invalidatePermissionCache: (userId: string) => Promise<void> };
const cache = (): PermissionCache => nodeRequire('../auth/permissionsCache') as PermissionCache;

export const listCustomRoles = (orgId: string) => current().listCustomRoles(orgId);
export const getCustomRole = (orgId: string, roleId: string) => current().getCustomRole(orgId, roleId);
export const assignmentsFor = (userId: string | null | undefined, groupIds?: readonly unknown[]) => current().assignmentsFor(userId, groupIds);
export const assignmentsOfOrg = (orgId: string) => current().assignmentsOfOrg(orgId);
export const usageCounts = (orgId: string) => current().usageCounts(orgId);

export async function createCustomRole(input: CreateRoleInput): Promise<CustomRole> {
    const role = await current().createCustomRole(input);
    await cache().invalidateAllPermissionCaches();
    return role;
}

export async function updateCustomRole(orgId: string, roleId: string, patch: UpdateRolePatch): Promise<CustomRole | null> {
    const role = await current().updateCustomRole(orgId, roleId, patch);
    if (role) await cache().invalidateAllPermissionCaches();
    return role;
}

export async function deleteCustomRole(orgId: string, roleId: string): Promise<DeleteResult | null> {
    const result = await current().deleteCustomRole(orgId, roleId);
    if (result && 'deleted' in result) await cache().invalidateAllPermissionCaches();
    return result;
}

export async function setSubjectRoles(input: SubjectRolesInput): Promise<{ added: string[]; removed: string[] }> {
    const result = await current().setSubjectRoles(input);
    if (result.added.length || result.removed.length) {
        if (input.userId) await cache().invalidatePermissionCache(input.userId);
        else await cache().invalidateAllPermissionCaches();
    }
    return result;
}

export async function dropForeignAssignments(userId: string, keepOrgId: string | null | undefined): Promise<number> {
    const n = await current().dropForeignAssignments(userId, keepOrgId);
    if (n) await cache().invalidatePermissionCache(userId);
    return n;
}

/** A group moved to another organisation: its additional roles of the old one grant nothing there, so they go. */
export async function dropForeignGroupAssignments(groupId: string, keepOrgId: string | null | undefined): Promise<number> {
    const n = await current().dropForeignGroupAssignments(groupId, keepOrgId);
    if (n) await cache().invalidateAllPermissionCaches();
    return n;
}

/** Tests: run the default instance on another database. */
export function _setOrgRoleStoreForTests(db: OrgRoleDb | null): void {
    instance = db ? createOrgRoleStore(db) : null;
}
