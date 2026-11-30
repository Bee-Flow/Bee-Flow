import { NAV_ITEMS, MOBILE_VISIBLE_TOP_TABS, MOBILE_EXTRA_TABS } from '../settingsNavItems';
import { CONSUMER_NAV_ITEMS } from './SettingsNav';
import type { NavRow } from './SettingsNav';
import type { OrgSubItem } from './settingsShellTypes';

/* What a phone may open: the five sections, Help, and Compliance (an org
 * sub-tab with a phone frame of its own). Both lists are decided in
 * settingsNavItems.tsx; this file only unions them. */
export const MOBILE_VISIBLE_TAB_SET: ReadonlySet<string> = new Set([...MOBILE_VISIBLE_TOP_TABS, ...MOBILE_EXTRA_TABS]);

/** The five section rows of Settings. Every member gets all five, on a phone too. */
export function getVisibleNavItems(): NavRow[] {
    return NAV_ITEMS;
}

/** The row the phone title bar names: a section, an org sub-tab or a consumer row. */
export function findActiveNavItem(activeTab: string, orgItems: OrgSubItem[]): { labelKey: string } | undefined {
    return NAV_ITEMS.find(i => i.id === activeTab)
        || orgItems.find(s => s.id === activeTab)
        || CONSUMER_NAV_ITEMS.find(i => i.id === activeTab);
}
