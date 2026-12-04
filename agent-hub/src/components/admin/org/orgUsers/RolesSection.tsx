import { ChevronDown, ChevronRight, Shield, Users } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import { ORG_ROLES, permissionsForRole } from '@/config/orgRoles';
import { translatePermission } from '@/config/permissionCopy';
import { useTranslation } from '@/hooks/useTranslation';
import RolePermissionEditor from '../RolePermissionEditor';
import { CHIP } from '@/components/shared/adminUi';
import { nOf } from '@/utils/plural';
import { cx, FOCUS_RING_INSET, TEXT_MD, TEXT_SM } from '@/ui/cx';
import type { OrgMember, OrgRolePermissions } from '../useOrgDirectory';
import { orgRoleLabel } from '../people/orgRoleLabel';

type OrgRole = (typeof ORG_ROLES)[number];

interface RolesSectionProps {
    users: OrgMember[];
    orgRolePerms: OrgRolePermissions[];
    editablePermissions: string[];
    /** Only an org admin may reshape what a role grants. */
    canEditRoles: boolean;
    onRolePermissionsSaved: (roleId: string, permissions: string[]) => void;
    /** Owned by the panel, so the open role survives a switch to another tab. */
    expandedRole: string | null;
    setExpandedRole: Dispatch<SetStateAction<string | null>>;
}

interface RoleRowProps extends Omit<RolesSectionProps, 'users' | 'expandedRole' | 'setExpandedRole'> {
    role: OrgRole;
    assignedCount: number;
    isExpanded: boolean;
    onToggle: () => void;
}

function RoleRow({ role, assignedCount, isExpanded, onToggle, orgRolePerms, editablePermissions, canEditRoles, onRolePermissionsSaved }: RoleRowProps) {
    const { t } = useTranslation();
    const rolePermissions: Array<{ id: string; label: string }> = permissionsForRole(role.id, orgRolePerms).map((p) => translatePermission(t, p));
    return (
        <div className="group">
            {/* A clickable row: stays a button (it carries the role's whole summary). */}
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={isExpanded}
                className={cx('flex w-full items-start gap-4 px-5 py-4 text-left transition-colors hover:bg-[var(--ui-bg-hover)]', FOCUS_RING_INSET)}
            >
                <div className="flex size-10 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
                    <Shield className="size-5 text-[var(--ui-text)]" strokeWidth={1.75} aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{orgRoleLabel(t, role.id)}</span>
                        <span className={CHIP}>{role.id}</span>
                        {assignedCount > 0 && (
                            <span className={cx('flex items-center gap-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                                <Users className="size-3" aria-hidden="true" />
                                {nOf(t, 'admin_people.role_assigned', assignedCount, '{count} person', '{count} people')}
                            </span>
                        )}
                    </div>
                    <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>{role.description}</p>

                    {/* Permission badges - always visible, as neutral theme
                        chips (the same for every role). */}
                    <div className="flex flex-wrap gap-1.5 mt-2">
                        {rolePermissions.map(p => (
                            <span key={p.id} className={CHIP}>
                                {p.label}
                            </span>
                        ))}
                    </div>
                </div>
                <div className="shrink-0 mt-1">
                    {isExpanded
                        ? <ChevronDown className="size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                        : <ChevronRight className="size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                    }
                </div>
            </button>

            {/* Expanded permission details + the org's own switches */}
            {isExpanded && (
                <RolePermissionEditor
                    role={role}
                    mapping={orgRolePerms}
                    editablePermissions={editablePermissions}
                    canEdit={canEditRoles}
                    onSaved={onRolePermissionsSaved}
                />
            )}
        </div>
    );
}

/** The Roles tab: every org role, what it grants, and (for an org admin) the switches. */
export default function RolesSection({ users, expandedRole, setExpandedRole, ...rest }: RolesSectionProps) {
    const { t } = useTranslation();
    // Count users with a specific role
    const getUsersWithRole = (roleId: string) => users.filter(u => u.orgRole === roleId && !u.isSystem).length;
    return (
        <div className="space-y-3">
            <div className="overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
                <div className="border-b border-[var(--ui-border)] px-5 py-4">
                    <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('admin.org_roles_title', 'Organisation Roles')}</h3>
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>
                        {t('admin.org_roles_desc', 'These roles define what members can do within your organisation. Assign roles in the Users tab.')}
                    </p>
                </div>
                <div className="divide-y divide-[var(--ui-border)]">
                    {ORG_ROLES.map(role => {
                        const isExpanded = expandedRole === role.id;
                        return (
                            <RoleRow
                                key={role.id}
                                role={role}
                                assignedCount={getUsersWithRole(role.id)}
                                isExpanded={isExpanded}
                                onToggle={() => setExpandedRole(isExpanded ? null : role.id)}
                                {...rest}
                            />
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
