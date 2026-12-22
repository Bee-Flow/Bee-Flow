// What the Roles screen shows about a role: its name, who holds it, what it
// grants per category and the permission rows of the checklists. Pure, so the
// components stay small and the rules can be read (and tested) in one place.

import type { GrantablePermission, OrgRoleRow, OrgRolesCatalog, RoleCounts } from '@/api/queries/orgRoles';
import { ORG_ROLES, permissionsForRole, type DescribedPermission } from '@/config/orgRoles';
import { translatePermission } from '@/config/permissionCopy';
import type { TranslateFn } from '@/hooks/useTranslation';
import { nOf } from '@/utils/plural';
import { orgRoleLabel } from '../people/orgRoleLabel';

/** The categories of a permission, in the order the screen lists them. */
const GROUP_ORDER = ['studio', 'actions', 'pages', 'admin', 'other'] as const;
export type PermissionGroup = (typeof GROUP_ORDER)[number];

/** Which role is only ever a main role. */
export const MAIN_ONLY_ROLE = 'org_admin';

function groupLabel(t: TranslateFn, group: PermissionGroup): string {
    switch (group) {
        case 'studio': return t('admin_people.roles_group_studio', 'Studio');
        case 'actions': return t('admin_people.roles_group_actions', 'Actions');
        case 'pages': return t('admin_people.roles_group_pages', 'Pages');
        case 'admin': return t('admin_people.roles_group_admin', 'Admin pages');
        default: return t('admin_people.roles_group_other', 'Other');
    }
}

const asGroup = (group: string | undefined): PermissionGroup => (GROUP_ORDER as readonly string[]).includes(group ?? '') ? group as PermissionGroup : 'other';

/** The category of each permission the catalogue lists. */
export function groupOfIds(grantable: readonly GrantablePermission[]): ReadonlyMap<string, PermissionGroup> {
    return new Map(grantable.map((p) => [p.id, asGroup(p.group)]));
}

/** One permission as a checklist row. */
export interface PermissionItem extends DescribedPermission {
    group: PermissionGroup;
    /** False: the editor does not hold it, so it cannot be added to a role (only taken off). */
    held?: boolean;
}

/** Every permission a custom role may hold, in the reader's language. */
export function grantableItems(t: TranslateFn, grantable: readonly GrantablePermission[]): PermissionItem[] {
    return grantable.map((p) => ({ ...translatePermission(t, { id: p.id, label: p.name, desc: p.description ?? '' }), group: asGroup(p.group), held: p.held !== false }));
}

/** The permissions a built-in role carries, as rows (role markers left out). */
export function itemsOfIds(t: TranslateFn, ids: readonly string[], groupOf: ReadonlyMap<string, PermissionGroup>): PermissionItem[] {
    return permissionsForRole('x', [{ id: 'x', permissions: [...ids] }])
        .filter((p) => p.id !== 'admin_compliance' || groupOf.has(p.id))
        .map((p) => ({ ...translatePermission(t, p), group: groupOf.get(p.id) ?? 'other' }));
}

export interface PermissionSection { group: PermissionGroup; label: string; items: PermissionItem[] }

/** Rows split per category, in the fixed order; empty categories are left out. */
export function sectionsOf(t: TranslateFn, items: readonly PermissionItem[]): PermissionSection[] {
    return GROUP_ORDER
        .map((group) => ({ group, label: groupLabel(t, group), items: items.filter((i) => i.group === group) }))
        .filter((s) => s.items.length > 0);
}

/** The rows whose name or description contains the search text. */
export function matchingItems<T extends DescribedPermission>(items: readonly T[], search: string): T[] {
    const needle = search.trim().toLowerCase();
    if (!needle) return [...items];
    return items.filter((i) => `${i.label} ${i.desc}`.toLowerCase().includes(needle));
}

/** The name of a role: a custom role's own, a built-in one translated. */
export function roleName(t: TranslateFn, role: OrgRoleRow): string {
    if (role.custom) return role.label || role.id;
    const known = orgRoleLabel(t, role.id);
    return known === role.id ? role.label || role.id : known;
}

export function roleDescription(role: OrgRoleRow): string {
    return role.description || ORG_ROLES.find((r) => r.id === role.id)?.description || '';
}

/** Built-in roles first (the order the server gives), then the custom ones by name. */
export function sortedRoles(t: TranslateFn, roles: readonly OrgRoleRow[]): OrgRoleRow[] {
    const builtin = roles.filter((r) => !r.custom);
    const custom = roles.filter((r) => r.custom).sort((a, b) => roleName(t, a).localeCompare(roleName(t, b)));
    return [...builtin, ...custom];
}

/** "Studio 6 · Admin pages 2 · Actions 1": how many permissions per category. */
export function accessSummary(t: TranslateFn, role: OrgRoleRow, groupOf: ReadonlyMap<string, PermissionGroup>): string {
    const counts = new Map<PermissionGroup, number>();
    for (const id of role.permissions) {
        const group = groupOf.get(id);
        if (group) counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    const parts = GROUP_ORDER.filter((g) => counts.has(g)).map((g) => `${groupLabel(t, g)} ${counts.get(g)}`);
    return parts.length ? parts.join(' · ') : t('admin_people.roles_no_access', 'No permissions');
}

/** How many people and groups hold the role, as main or additional role. */
export function holders(counts: RoleCounts | undefined): { people: number; groups: number } {
    return { people: (counts?.mainUsers ?? 0) + (counts?.extraUsers ?? 0), groups: (counts?.mainGroups ?? 0) + (counts?.extraGroups ?? 0) };
}

/** "3 people · 1 group", or "Nobody yet". */
export function whoText(t: TranslateFn, counts: RoleCounts | undefined): string {
    const { people, groups } = holders(counts);
    const parts = [
        people > 0 && nOf(t, 'admin_people.summary_people', people, '{count} person', '{count} people'),
        groups > 0 && nOf(t, 'admin_people.summary_groups', groups, '{count} group', '{count} groups'),
    ].filter((p): p is string => !!p);
    return parts.length ? parts.join(' · ') : t('admin_people.roles_nobody', 'Nobody yet');
}

/** The ids of a built-in role's permissions that the organisation may switch. */
export function editableOf(role: OrgRoleRow, catalog: OrgRolesCatalog): string[] {
    const editable = new Set(catalog.editablePermissions);
    return role.permissions.filter((id) => editable.has(id));
}

export const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id) => b.includes(id));
