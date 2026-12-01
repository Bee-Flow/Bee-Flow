import { STUDIO_APPS } from '@/components/admin/Studio/studioApps';
import { canSeeStudio, studioGateContext, studioNavSections, type StudioNavUser } from '@/components/admin/Studio/studioNav';
import { useEntitlements } from '@/components/licensing/EntitlementsContext';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { studioEntryPage } from '@/components/shell/sidebar/sidebarNav';
import { useRuntimeStudioApps } from '@/moduleRuntime/registry';

type Check = (id: string) => boolean;

/**
 * Where Studio opens for this person, or null for someone who has no Studio: the switch's own answer (sections and
 * gates alike), for the places that name Studio without drawing the menu (the search, the overview page).
 */
export function useStudioPage({ user, hasPermission, isMobile }: {
    user: (StudioNavUser & { simpleMode?: boolean }) | null | undefined;
    hasPermission: Check;
    isMobile: boolean;
}): string | null {
    const { hasFeature: hasLicenseFeature } = useLicenseContext();
    const { can, lockReason, loading, error } = useEntitlements();
    const runtimeApps = useRuntimeStudioApps();
    if (isMobile || user?.simpleMode) return null;
    const ctx = studioGateContext({ user, hasLicenseFeature, hasPermission, can, lockReason, entitlementsLoading: loading, entitlementsError: error });
    const sections = studioNavSections([...STUDIO_APPS, ...runtimeApps], ctx);
    return canSeeStudio({ user, sections }) && sections.length > 0 ? studioEntryPage(user, sections) : null;
}
