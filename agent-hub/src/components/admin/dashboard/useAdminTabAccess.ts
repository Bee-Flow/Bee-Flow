// Which dashboard tabs a viewer may open, in one place: the dashboard itself and
// the way in (the profile menu's dashboard link) ask the same question, so the
// link shows exactly when at least one tab would open.

import { useDeploymentMode } from '@/hooks/useDeploymentMode';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { complianceAvailable, homeShieldEnabled } from '@/components/licensing/privacyCompliance';
import { useEntitlements } from '@/components/licensing/EntitlementsContext';
import { isOrgAdminRole, isPlatformAdmin, isHomeOrgAdmin } from '@/utils/adminAccess';
import { ADMIN_TABS, canOpenAdminTab, type AdminTab } from './adminTabs';
import { useSteadyLicenceTier } from './useSteadyLicenceTier';

/** The user fields the tab gates read. */
export type AdminTabUser = {
    isAdmin?: boolean | null;
    role?: string | null;
    orgRole?: string | null;
    permissions?: string[] | null;
};

/**
 * The permission test of the dashboard. A platform admin holds every one; anyone
 * else what their permission list says, and `org_admin` also by an organisation
 * role that administers the organisation (the test Settings > Organisation used,
 * useSettingsAccess canSeeOrg), so an organisation admin by role opens the
 * Organisation tab.
 */
function adminPermissionCheck(user: AdminTabUser | null | undefined): (perm: string) => boolean {
    if (isPlatformAdmin(user)) return () => true;
    const perms = user?.permissions || [];
    const orgAdminByRole = isOrgAdminRole(user?.orgRole);
    return (perm) => perms.includes('all') || perms.includes(perm) || (perm === 'org_admin' && orgAdminByRole);
}

export interface AdminTabAccessResult {
    hasPermission: (perm: string) => boolean;
    /** Platform admin: users.role 'admin' or the session flag, never the 'all' permission. */
    isSuperAdmin: boolean;
    checkTabAccess: (tab: AdminTab | undefined) => boolean;
    /** At least one tab opens (or the viewer is a platform admin / holds 'all'). */
    canOpenDashboard: boolean;
    /**
     * A first read of the licence status is still out and this tab remembers no
     * answer: until it answers, the tier reads as Community, so a refused
     * tier-gated tab may still open (the dashboard waits instead of saying
     * "access denied" for a moment). A failed read keeps the last answer
     * (useSteadyLicenceTier), so a transient failure never takes rows away.
     */
    gatesPending: boolean;
}

/** The tab gates for this viewer on this install (deployment mode, licence tier). */
export function useAdminTabAccess(user: AdminTabUser | null | undefined): AdminTabAccessResult {
    const { isCloud, isSelfHosted } = useDeploymentMode();
    const { serverOverride } = useLicenseContext();
    const { tier, pending: licencePending } = useSteadyLicenceTier();
    const isSuperAdmin = isPlatformAdmin(user);
    const hasPermission = adminPermissionCheck(user);
    const entitlements = useEntitlements();
    const hasCapability = (capability: string) => capability === 'compliance_hub_gdpr'
        ? complianceAvailable(entitlements)
        : entitlements.loading || entitlements.degraded || !!entitlements.error || entitlements.can(capability);
    const checkTabAccess = (tab: AdminTab | undefined) => {
        if (tab?.id === 'security' && !isSuperAdmin && !(isHomeOrgAdmin(user) && homeShieldEnabled(entitlements, user))) return false;
        return canOpenAdminTab(tab, {
            isCloud, isSelfHosted, tier, serverOverride: !!serverOverride, isSuperAdmin, hasPermission, hasCapability,
        });
    };
    const canOpenDashboard = isSuperAdmin || hasPermission('all') || ADMIN_TABS.some(tab => checkTabAccess(tab));
    return { hasPermission, isSuperAdmin, checkTabAccess, canOpenDashboard, gatesPending: licencePending || entitlements.loading };
}
