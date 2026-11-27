import { ORG_ROLES } from '../../config/orgRoles';

type Translate = (key: string, fallback?: string) => string;

/** An org role's name in the interface language; the ORG_ROLES name is the fallback. */
function orgRoleName(id: string, name: string, t: Translate): string {
    switch (id) {
        case 'org_admin': return t('admin_people.role_org_admin', name);
        case 'dpo': return t('admin_people.role_dpo', name);
        case 'isms_auditor': return t('admin_people.role_isms_auditor', name);
        case 'agent_admin': return t('admin_people.role_agent_admin', name);
        case 'agent_editor': return t('admin_people.role_agent_editor', name);
        case 'member': return t('admin_people.role_member', name);
        default: return name;
    }
}

/**
 * The words on a person's role chip (the Settings mini-card and the
 * Preferences profile strip).
 *
 * One source for both, so they cannot drift again: the two screens each kept
 * a hand-written English table that lacked dpo and isms_auditor, so those
 * read 'Dpo' and 'Isms Auditor' while ORG_ROLES (config/orgRoles.js, the list
 * the role pickers offer) already had their real names.
 *
 *   - no role       → null (the caller draws no chip)
 *   - 'admin'       → the deployment super-admin, which is not an org role
 *   - an org role   → its name from the dictionary (the admin People screen's
 *                     words), the ORG_ROLES name when the dictionary has none
 *   - anything else → the id prettified ('team_lead' → 'Team Lead')
 */
export function roleLabel(
    role: string | null | undefined,
    t: Translate,
): string | null {
    if (!role) return null;
    if (role === 'admin') return t('settings.role_admin', 'Admin');
    const known = ORG_ROLES.find((r) => r.id === role)?.name;
    if (known) return orgRoleName(role, known, t);
    return role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
