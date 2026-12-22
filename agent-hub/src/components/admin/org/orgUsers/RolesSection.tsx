import { useMemo, useState } from 'react';
import { useComplianceAvailable } from '@/components/licensing/privacyCompliance';
import { useAdminOrgScope } from '@/api/adminOrgScope';
import { useOrgRoleAssignments, useOrgRolesCatalog, useOrgRoleWrites } from '@/api/queries/orgRoles';
import Spinner from '@/components/shared/Spinner';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import NewRoleDrawer from '../roles/NewRoleDrawer';
import RoleDrawer, { type RoleTab } from '../roles/RoleDrawer';
import RolesOverview from '../roles/RolesOverview';

interface RolesSectionProps {
    /** Only an org admin may reshape the roles; everyone else reads them. */
    canEditRoles: boolean;
}

type Open = { kind: 'role'; roleId: string; tab: RoleTab } | { kind: 'new'; startFrom?: string } | null;

/** The Roles tab: every role of the organisation, and (for an org admin) the drawers that change them. */
export default function RolesSection({ canEditRoles }: RolesSectionProps) {
    const { t } = useTranslation();
    const orgId = useAdminOrgScope();
    const { catalog: stored, loading, error } = useOrgRolesCatalog(orgId);
    const compliance = useComplianceAvailable();
    // Only the grantable choices change. Keep the saved arrays intact so
    // editing an unrelated permission cannot revoke a dormant assignment.
    const catalog = useMemo(() => compliance ? stored : {
        ...stored, customGrantable: stored.customGrantable.filter(p => p.id !== 'admin_compliance'),
    }, [stored, compliance]);
    const { assignments } = useOrgRoleAssignments(orgId);
    const writes = useOrgRoleWrites(orgId);
    const [open, setOpen] = useState<Open>(null);
    if (loading) {
        return <div className={cx('flex items-center justify-center gap-2 text-[var(--ui-text-muted)]', TEXT_MD)}><Spinner size="sm" /> {t('admin_org.user_mgmt_loading', 'Loading data...')}</div>;
    }
    if (error && catalog.roles.length === 0) {
        return <p role="alert" className={cx('m-0 text-[var(--ui-danger)]', TEXT_SM)}>{t('admin_people.roles_load_failed', 'The roles could not be loaded.')}</p>;
    }
    const role = open?.kind === 'role' ? catalog.roles.find((r) => r.id === open.roleId) : undefined;
    return (
        <>
            <RolesOverview catalog={catalog} canEdit={canEditRoles} onOpen={(roleId, tab) => setOpen({ kind: 'role', roleId, tab })} onNew={() => setOpen({ kind: 'new' })} />
            {open?.kind === 'role' && role && (
                <RoleDrawer
                    key={role.id}
                    role={role}
                    tab={open.tab}
                    onTab={(tab) => setOpen({ kind: 'role', roleId: role.id, tab })}
                    catalog={catalog}
                    assignments={assignments}
                    orgId={orgId}
                    canEdit={canEditRoles}
                    writes={writes}
                    onClose={() => setOpen(null)}
                    onDuplicate={() => setOpen({ kind: 'new', startFrom: role.id })}
                />
            )}
            {open?.kind === 'new' && (
                <NewRoleDrawer
                    key={open.startFrom ?? 'empty'}
                    catalog={catalog}
                    writes={writes}
                    startFrom={open.startFrom}
                    onClose={() => setOpen(null)}
                    onCreated={(roleId) => setOpen({ kind: 'role', roleId, tab: 'permissions' })}
                />
            )}
        </>
    );
}
