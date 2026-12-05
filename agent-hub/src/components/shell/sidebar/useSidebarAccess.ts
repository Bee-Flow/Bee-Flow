import { useMoreAccess } from '@/authedApp/useMoreAccess';
import { useStudioSectionData } from './useStudioSectionData';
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
 * permissions behind the Studio entry, and what they have under More
 * (useMoreAccess, the overview page's and the search's answer too).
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
        can: canUseCapability, lockReason: entitlementLockReason,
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

    // Per-Studio-section recent items + counts for the rail.
    const data = useStudioSectionData({ countsEnabled: studioCountsEnabled });

    const studioSections = studioNavSections([...STUDIO_APPS, ...data.runtimeStudioApps], gateCtx);
    const canSeeStudio = studioSurface && canSeeStudioFor({ user, sections: studioSections });

    const { access: more, lists: moreLists } = useMoreAccess({ user, hasPermission, isMobile, currentPage });

    return {
        hasLicenseFeature, deploymentMode, hasPermission, canUseCapability,
        studioSections, canSeeStudio, data,
        /** What of More this person has. */
        more,
        /** The apps, forms and webpages behind it (null while a list has not answered). */
        moreLists,
    };
}
