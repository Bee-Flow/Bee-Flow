// The roles an admin can pick in the user and group editors: the built-in ones
// and the organisation's own, plus the small rules around "main role" and
// "additional roles" (org_admin is only ever a main role; the main role is not
// also an additional one).

import { ORG_ROLES } from '@/config/orgRoles';
import type { TranslateFn } from '@/hooks/useTranslation';
import { RoleWriteError, type OrgRolesCatalog } from '@/api/queries/orgRoles';
import { orgRoleLabel } from '../people/orgRoleLabel';

export interface RoleOption {
    id: string;
    label: string;
    description?: string;
    custom: boolean;
}

/** The role that can only be a main role. */
const MAIN_ONLY_ROLE = 'org_admin';

/** Built-in roles first (in the product's order), then the organisation's custom roles by name. */
export function roleOptionsFrom(catalog: OrgRolesCatalog, t: TranslateFn): RoleOption[] {
    const builtIn = ORG_ROLES.map((r) => ({ id: r.id, label: orgRoleLabel(t, r.id), description: r.description, custom: false }));
    const custom = catalog.roles
        .filter((r) => r.custom)
        .map((r) => ({ id: r.id, label: r.label || orgRoleLabel(t, r.id), description: r.description, custom: true }))
        .sort((a, b) => a.label.localeCompare(b.label));
    return [...builtIn, ...custom];
}

/** The roles that may be added next to `main`: not the main-only role, not the main role itself. */
export function extraRoleOptions(options: readonly RoleOption[], main: string | null | undefined): RoleOption[] {
    return options.filter((o) => o.id !== MAIN_ONLY_ROLE && o.id !== main);
}

/** The additional roles to show: the edited set, else the stored one, without roles that no longer exist and without the main role. */
export function shownExtras(edited: readonly string[] | undefined, stored: readonly string[], options: readonly RoleOption[], main: string | null | undefined): string[] {
    const allowed = new Set(extraRoleOptions(options, main).map((o) => o.id));
    return (edited ?? stored).filter((id) => allowed.has(id));
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
    return a.length === b.length && a.every((id) => b.includes(id));
}

/** `next` as the form's edited value: undefined (unchanged) when it equals what is stored. */
export function editedExtras(next: readonly string[], stored: readonly string[]): string[] | undefined {
    return sameSet(next, stored) ? undefined : [...next];
}

const REFUSALS: Record<string, [key: string, fallback: string]> = {
    main_only_role: ['admin_role_pick.refused_main_only', 'Organisation admin can only be a main role, not an additional one.'],
    extra_role_limit: ['admin_role_pick.refused_limit', 'That is more additional roles than allowed. Remove one first.'],
    role_not_grantable: ['admin_role_pick.refused_not_grantable', 'You can only give roles whose permissions you hold yourself.'],
    permission_not_held: ['admin_role_pick.refused_not_grantable', 'You can only give roles whose permissions you hold yourself.'],
    unknown_org_role: ['admin_role_pick.refused_unknown', 'One of these roles no longer exists. Reload the page and try again.'],
};

/** A refused role write in plain words (the server's own sentence when the code is not one we know). */
export function roleRefusalText(err: unknown, t: TranslateFn): string {
    if (err instanceof RoleWriteError) {
        const known = err.code ? REFUSALS[err.code] : undefined;
        return known ? t(known[0], known[1]) : err.message;
    }
    return t('admin_role_pick.refused_generic', 'The roles could not be saved. Try again.');
}
