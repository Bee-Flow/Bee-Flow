import { GROUPS, ORG } from '@/components/shared/useAudienceActions';
import type { ItemHome } from '@/ui/HomeChip';
import { visibilityOf, type VisibilityWebpage } from '../webpageVisibility';

/** Where a webpage lives, as the home chip and the Share dialog say it. */
export function webpageHome(page: VisibilityWebpage | null | undefined): ItemHome {
    const { mode } = visibilityOf(page);
    if (mode === ORG) return { kind: 'organisation' };
    if (mode === GROUPS) return { kind: 'people', count: Array.isArray(page?.sharedGroups) ? page.sharedGroups.length : 0 };
    return { kind: 'private' };
}

/**
 * Anyone but the owner can open it: an audience, or a live public link. A
 * private page shows no home at all ("Private" on every card of your own is
 * noise); a shared one says with whom.
 */
export function isSharedWebpage(page: VisibilityWebpage | null | undefined): boolean {
    const { isPublic } = visibilityOf(page);
    return isPublic || webpageHome(page).kind !== 'private';
}
