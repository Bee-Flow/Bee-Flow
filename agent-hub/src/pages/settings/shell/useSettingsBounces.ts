import { useEffect } from 'react';
import { MOBILE_VISIBLE_TAB_SET } from './settingsShellData';

export interface SettingsBounceFacts {
    activeTab: string;
    setActiveTab: (id: string) => void;
    entitlementsLoading: boolean;
    canUseLearning: boolean;
    isMobile: boolean;
    phoneExemptTab: boolean;
}

/** The redirects for a page this person cannot (or may no longer) open. */
export function useSettingsBounces({
    activeTab, setActiveTab, entitlementsLoading, canUseLearning, isMobile, phoneExemptTab,
}: SettingsBounceFacts): void {
    // Learn without the capability: the welcome email links straight to
    // /app/settings/learning (BFSF-279), so a plan without it would land on an
    // empty page. It opens Help instead, where Learn lives, once the
    // entitlements are known.
    useEffect(() => {
        if (activeTab === 'learning' && !entitlementsLoading && !canUseLearning) {
            setActiveTab('help_support');
        }
    }, [activeTab, entitlementsLoading, canUseLearning, setActiveTab]);

    // Phone: Learn opens Help (Learn is a desktop page), anything else a phone
    // cannot open (org/account sub-tabs) opens Account. The two licence pages
    // in phoneExemptTab stay, so a subscribe redirect or a Stripe return still
    // lands somewhere usable.
    useEffect(() => {
        if (!isMobile || phoneExemptTab) return;
        if (activeTab === 'learning') setActiveTab('help_support');
        else if (!MOBILE_VISIBLE_TAB_SET.has(activeTab)) setActiveTab('preferences');
    }, [isMobile, activeTab, phoneExemptTab, setActiveTab]);
}
