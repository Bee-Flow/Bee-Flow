/**
 * The settings sidebar rows — DERIVED from the URL table, not listed a second
 * time.
 *
 * G1 was exactly one divergence: 'security' sat in the nav list and in the
 * mobile subset while SETTINGS_TOP_LEVEL_TAB_IDS omitted it, so the row
 * rendered, the click left the address bar untouched, and
 * /app/settings/security opened Preferences. The cause was that a nav row and
 * an address were two hand-written literals with nothing comparing them.
 *
 * So the rows are built FROM SETTINGS_TOP_LEVEL_TAB_IDS (authedApp/
 * settingsRoutes.ts), in that order, minus the ids that are pages of their own
 * (SETTINGS_PAGE_TABS: Learn). Settings has six sections: Account,
 * Appearance, Bee and privacy, Notifications, Connections, Help. settingsRoutes.test.ts
 * pins both directions.
 */
import { Bell, LifeBuoy, Lightbulb, Link2, Palette, UserRound } from 'lucide-react';
import React from 'react';
import { SETTINGS_PAGE_TABS, SETTINGS_TOP_LEVEL_TAB_IDS } from '../../authedApp/settingsRoutes';

const ICON = { width: 15, height: 15, strokeWidth: 1.75, 'aria-hidden': true } as const;

/* ── Presentation per section id: label key + icon, nothing about routing ── */
const NAV_ROW_BY_ID: Record<string, { labelKey: string; icon: React.ReactElement }> = {
    preferences: { labelKey: 'member_settings.account', icon: <UserRound {...ICON} /> },
    appearance: { labelKey: 'settings.appearance', icon: <Palette {...ICON} /> },
    memory: { labelKey: 'member_settings.bee_privacy', icon: <Lightbulb {...ICON} /> },
    notifications: { labelKey: 'settings.notifications', icon: <Bell {...ICON} /> },
    integrations: { labelKey: 'settings.connections', icon: <Link2 {...ICON} /> },
    help_support: { labelKey: 'member_settings.help_title', icon: <LifeBuoy {...ICON} /> },
};

// The other direction of the same coupling: a presentation row whose id is not
// an addressable section is never built into NAV_ITEMS, so it renders nowhere.
// settingsRoutes.test.ts compares these keys to the section ids so that orphan
// is loud instead of invisible.
export const SETTINGS_NAV_ROW_IDS = Object.keys(NAV_ROW_BY_ID);

/** The top-level ids that are sections of Settings (in URL order). */
export const SETTINGS_SECTION_IDS: string[] = SETTINGS_TOP_LEVEL_TAB_IDS.filter(id => !SETTINGS_PAGE_TABS.includes(id));

/* ── What a phone does not get ───────────────────────────────────────────── */
// Learn is a desktop page (a lesson plays beside the app). Connections has
// tiles that work at 390 px, so a phone gets it. This is the ONLY place the
// phone trim is decided.
export const SETTINGS_DESKTOP_ONLY_TABS = ['learning'];

/** The top-level ids a phone may open: the six sections. */
export const MOBILE_VISIBLE_TOP_TABS = SETTINGS_TOP_LEVEL_TAB_IDS
    .filter(id => !SETTINGS_DESKTOP_ONLY_TABS.includes(id));

/**
 * Ids that a phone reaches WITHOUT being top-level tabs: Compliance (an org
 * sub-tab with a phone frame of its own; a DPO carries its deadlines around).
 */
export const MOBILE_EXTRA_TABS = ['org_compliance'];

// An addressable section with no presentation row renders as a visibly wrong
// row (and shouts in the console) instead of throwing at import time;
// settingsRoutes.test.ts is what turns it red before it ships.
const FALLBACK_ICON = <Link2 {...ICON} />;

/**
 * The nav rows, in URL order. NAV_ITEMS[0] is Account ('preferences'), where
 * every bounce (phone, unknown segment, a page this person cannot open) lands.
 */
export const NAV_ITEMS = SETTINGS_SECTION_IDS.map((id) => {
    const row = NAV_ROW_BY_ID[id];
    if (row) return { id, ...row };
    console.error(`[Settings] '${id}' is addressable but has no nav row — add one in settingsNavItems.tsx`);
    return { id, labelKey: `settings.${id}`, icon: FALLBACK_ICON };
});
