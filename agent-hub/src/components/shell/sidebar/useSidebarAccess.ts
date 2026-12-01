import { useApprovalsNav } from './useApprovalsNav';
import { canSeeApps as canSeeAppsFor } from '@/authedApp/appsAccess';
import { canOpenMeetings } from '@/authedApp/meetingsAccess';
import { useStudioSectionData } from './useStudioSectionData';
import { useToolboxWebpages } from './useToolboxWebpages';
import { isOrgAdminLike as isOrgAdminUser } from '@/utils/orgAdmin';
import { STUDIO_APPS } from '../../admin/Studio/studioApps';
import { canSeeStudio as canSeeStudioFor, studioGateContext, studioNavSections } from '../../admin/Studio/studioNav';
import type { StudioNavUser } from '../../admin/Studio/studioNav';
import { useEntitlements } from '../../licensing/EntitlementsContext';
import { useLicenseContext } from '../../licensing/LicenseContext';

type Check = (id: string) => boolean;
type LockReason = (id: string) => string | null;

interface SidebarUser extends StudioNavUser {
    permissions?: string[] | null;
    simpleMode?: boolean;
    organizationId?: string | null;
}

/**
 * What this person may see in the sidebar: the licence, the entitlements and
 * permissions behind the Studio entry, the published apps, forms and webpages, and the
 * approvals they handle (for the Studio rail; this sidebar has no Approvals
 * row).
 */
export function useSidebarAccess({ user, isMobile, currentPage, hasPermissionProp }: {
    user: SidebarUser | null | undefined;
    isMobile: boolean;
    currentPage?: string;
    hasPermissionProp?: Check | null;
}) {
    const { hasFeature: hasLicenseFeature, deploymentMode } = useLicenseContext();
    // Effective-permission check for the Studio section gates. AgentHub passes
    // the real resolver; fall back to a permissions spot-check so the sidebar
    // renders sanely if a caller omits it.
    const hasPermission: Check = hasPermissionProp || ((perm) => {
        const perms = user?.permissions || [];
        return perms.includes('all') || perms.includes(perm);
    });
    // `lockReason` decides hide-vs-lock for the Studio rows. While the
    // entitlements are still LOADING (every page load) or their fetch FAILED,
    // `can` answers false for everything and lockReason would call each gated
    // section 'ceiling' — so a licensed org watched its sections flash
    // "Available on a higher plan" on every load. A row is only locked once
    // the answer is real; until then the failed gate hides the row.
    const {
        can: canUseCapability, orgHas, lockReason: entitlementLockReason,
        loading: entitlementsLoading, error: entitlementsError,
    } = useEntitlements();
    const lockReason: LockReason = (entitlementsLoading || entitlementsError || !entitlementLockReason)
        ? () => null
        : entitlementLockReason;

    // Gate context + the resolved rows come from studioNav.js, shared with the
    // Studio rail, the Start screen and the shell's direct-URL guard so they
    // cannot answer the gate question differently.
    const gateCtx = studioGateContext({ user, hasLicenseFeature, hasPermission, can: canUseCapability, lockReason });

    // Who gets Studio at all: a builder, or anyone for whom at least one
    // section passes its own gate (studioNav.canSeeStudio). Simple Mode and
    // phones run the simplified surface. Decided here on the built-in
    // sections, before the hook below, so the counts poll stays off for
    // everyone without Studio; the final answer adds the runtime modules.
    // The counts only show in the Studio rail (Studio is a line in the
    // profile menu, without a panel), so they are fetched on Studio pages only.
    const studioSurface = !user?.simpleMode && !isMobile;
    const studioCountsEnabled = studioSurface && currentPage === 'studio'
        && canSeeStudioFor({ user, sections: studioNavSections(STUDIO_APPS, gateCtx) });

    // Published apps/forms + per-Studio-section recent items + counts for the flyouts.
    const canSeeApps = canSeeAppsFor({ can: canUseCapability, orgHas, hasPermission });
    const data = useStudioSectionData({ currentPage, canSeeApps, hasPermission, hasLicenseFeature, user, countsEnabled: studioCountsEnabled });

    // Webpages, in the Toolbox row: seen with the licence, made with use_webpages too. Not on a phone.
    const toolboxWebpages = useToolboxWebpages({ can: canUseCapability, hasLicenseFeature, hasPermission, isMobile });

    const studioSections = studioNavSections([...STUDIO_APPS, ...data.runtimeStudioApps], gateCtx);
    const canSeeStudio = studioSurface && canSeeStudioFor({ user, sections: studioSections });

    // "Waiting on you" — how many approvals this person can decide right now
    // (the badge), and whether the Studio rail lists Approvals at all.
    // LICENCE: /approvals/facets is a gated route, so polling it without
    // `approvals` would only collect 403s. ROLE: `use_approvals` says this
    // person handles them. Deliberately NOT the Studio/builder gate: an
    // assignee is often exactly the person with no builder rights.
    const canBrowseApprovals = hasLicenseFeature('approvals') && hasPermission('use_approvals');
    const { pendingCount: pendingApprovalCount, hasApprovals } = useApprovalsNav({
        canBrowseApprovals,
        // The org scope needs an organisation: a platform admin without one
        // would only collect a 403 on every poll.
        isOrgAdmin: isOrgAdminUser(user) && !!user?.organizationId,
    });

    // Meetings: a row of its own for anyone the meeting gate lets in.
    const canSeeMeetings = canOpenMeetings({ user, hasLicenseFeature, hasPermission });

    return {
        hasLicenseFeature, deploymentMode, hasPermission, canUseCapability, canSeeMeetings,
        studioSections, canSeeStudio, data,
        toolboxWebpages,
        canBrowseApprovals, pendingApprovalCount, hasApprovals,
    };
}
