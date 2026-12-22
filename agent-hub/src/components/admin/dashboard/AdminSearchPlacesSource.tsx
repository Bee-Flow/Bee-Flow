// The admin pages and tabs this viewer gets, handed to the one search while its
// overlay is open (shell/useAdminSearchPlaces loads this module on demand, so
// the hub's main chunk carries none of it). The same view model as the menu:
// the tab gates, the rail rows and the pages, on the organisation the dashboard
// would show (read, never written: persist false). Mounted only while the
// overlay is open, so no admin request leaves before someone searches.

import { useEffect, useRef } from 'react';
import { useShellProps } from '@/authedApp/useShellProps';
import type { OrgFactsUser } from '@/components/admin/organisation/orgSections';
import type { SearchPlace } from '@/components/shell/searchPlaces';
import { useTranslation } from '@/hooks/useTranslation';
import { useAdminRail } from './adminRailRows';
import { foldAdminPages } from './adminPages';
import { adminSearchPlaces } from './adminSearchPlaces';
import { ADMIN_TABS } from './adminTabs';
import { useAdminOrg } from './useAdminOrg';
import { useAdminTabAccess } from './useAdminTabAccess';

type SourceUser = OrgFactsUser & Readonly<Record<string, unknown>>;

export default function AdminSearchPlacesSource({ onPlaces }: { onPlaces: (places: SearchPlace[]) => void }) {
    const { t } = useTranslation();
    const { user } = useShellProps<SourceUser, never>({});
    const { isSuperAdmin, checkTabAccess } = useAdminTabAccess(user);
    const choice = useAdminOrg(user, '', { persist: false });
    const tabs = ADMIN_TABS.filter(tab => checkTabAccess(tab));
    const { sections, sameOrganisation } = useAdminRail({ user, choice, tabs, isPlatformAdmin: isSuperAdmin, t });
    const places = adminSearchPlaces(foldAdminPages(sections, t, sameOrganisation), t);
    // Handed up when they change (the gates and the organisation's availability arrive one by one).
    const signature = places.map(p => `${p.id}=${p.label}`).join('|');
    const sent = useRef<string | null>(null);
    useEffect(() => {
        if (sent.current === signature) return;
        sent.current = signature;
        onPlaces(places);
    });
    return null;
}
