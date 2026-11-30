import { useEffect, useState } from 'react';
import { useWebpagesListQuery } from '@/api/queries/webpagesShell';
import { canCreateWebpages, canSeeWebpages } from '@/authedApp/appsAccess';
import { readNavHas, writeNavHas } from './sidebarTokens';
import type { SidebarWebpage } from './sidebarNav';

type Check = (id: string) => boolean;

const NO_ROWS: SidebarWebpage[] = [];

/**
 * The webpages behind the sidebar's Toolbox row: the same list (and cache) as
 * the Webpages tab, read only for someone the webpages licence lets in, never
 * on a phone. Null when the row has no webpages to offer: nothing shared with
 * this person and no right to make one. Until the first answer the row trusts
 * what it saw last time (like the apps and forms), so it does not pop in after
 * every load.
 */
export function useToolboxWebpages({ can, hasLicenseFeature, hasPermission, isMobile }: {
    can: Check;
    hasLicenseFeature: Check;
    hasPermission: Check;
    isMobile: boolean;
}): { rows: SidebarWebpage[]; canCreate: boolean } | null {
    const enabled = !isMobile && canSeeWebpages({ can, hasLicenseFeature });
    const canCreate = enabled && canCreateWebpages({ can, hasLicenseFeature, hasPermission });
    const query = useWebpagesListQuery<SidebarWebpage>(enabled);
    const [remembered] = useState(() => readNavHas('webpages'));
    const rows = query.data ?? NO_ROWS;
    const count = rows.length;
    useEffect(() => {
        if (enabled && query.isSuccess) writeNavHas('webpages', count > 0);
    }, [enabled, query.isSuccess, count]);
    const hasWebpages = enabled && (query.data ? count > 0 : remembered);
    return canCreate || hasWebpages ? { rows, canCreate } : null;
}
