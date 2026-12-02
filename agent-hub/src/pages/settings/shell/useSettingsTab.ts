import { useCallback, useEffect, useState } from 'react';
import {
    isUnknownSettingsPath,
    settingsTabFromPath,
    settingsPathForTab,
    settingsOrgDeepSegsFromPath,
} from '@/authedApp/settingsRoutes';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { navigate, useLocation } from '@/router/history';
import type { OrgDeepSegs } from './useComplianceNavigation';

/**
 * The active settings tab, kept in sync with the URL: /app/settings/{section}
 * or /app/settings/organisation/{sub}. Back/forward buttons just work.
 * `activeTab` can be a top-level id OR an org sub-item id (e.g. 'license', 'org_users').
 */
export function useSettingsTab() {
    const [activeTab, setActiveTabState] = useState<string>(() => settingsTabFromPath() || 'preferences');
    // Extra path segments below the Compliance sub-tab (section + check id).
    const [orgDeepSegs, setOrgDeepSegs] = useState<OrgDeepSegs>(() => settingsOrgDeepSegsFromPath());
    const setActiveTab = useCallback((id: string) => {
        setActiveTabState(id);
        setOrgDeepSegs({ seg1: '', seg2: '' });
        const url = settingsPathForTab(id);
        if (window.location.pathname !== url) navigate(url, { state: { page: 'settings' } });
    }, []);
    // Back, Forward and a move from elsewhere (the menu, the search) while Settings is open: the address decides.
    const location = useLocation();
    useAdjustOnChange([location], () => {
        const tab = settingsTabFromPath(location.pathname);
        if (tab) setActiveTabState(tab);
        setOrgDeepSegs(settingsOrgDeepSegsFromPath(location.pathname));
    });

    // A section that does not exist opened the first one: the address then says so too.
    useEffect(() => {
        if (isUnknownSettingsPath(location.pathname)) navigate(settingsPathForTab('preferences'), { replace: true, state: { page: 'settings' } });
    }, [location]);

    return { activeTab, setActiveTab, setActiveTabState, orgDeepSegs, setOrgDeepSegs };
}
