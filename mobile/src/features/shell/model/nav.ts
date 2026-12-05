/**
 * The drawer's fixed rows — the web sidebar's two actions (New chat and
 * Search, agent-hub sidebar/SidebarChrome.tsx SidebarActions) and its places
 * (sidebar/sidebarNav.tsx buildPlaces: Agents, Cowork, Documents, Projects),
 * in its order, with its i18n keys and its Lucide glyphs. sidebarNav.lockstep.test.ts
 * reads the web files and fails when either list moves on without this one.
 *
 * Only the SPEC lives here, the web's lists in full. The phone's drawer draws
 * New chat, Approvals (conditional), Search and Agents; Cowork, Documents and
 * Projects open from the Studio tab and the sitemap instead. The web keeps
 * Tasks and Meetings behind More (a person adds them to their own menu); on
 * the phone Meetings is the Record tab.
 */

import type { StudioAppMeta } from '@/features/apps';
import type { IconName } from '@/shared/ui';

export interface NavSpec {
    /** The web's row key. */
    key: string;
    labelKey: string;
    labelFallback: string;
    icon: IconName;
    /** Where the row opens on the phone. */
    href: string;
}

/** Pinned at the top of the drawer: ask, find. */
export const CORE_NAV = [
    { key: 'new-chat', labelKey: 'shell.new_chat', labelFallback: 'New chat', icon: 'PenLine', href: '/' },
    { key: 'search', labelKey: 'shell.search', labelFallback: 'Search', icon: 'Search', href: '/search' },
] as const satisfies readonly NavSpec[];

/** The places: the catalogue, delegation, the content members come back for, teamwork. */
export const SECONDARY_NAV = [
    { key: 'agents', labelKey: 'shell.places.agents', labelFallback: 'Agents', icon: 'Bot', href: '/agents' },
    { key: 'cowork', labelKey: 'shell.places.cowork', labelFallback: 'Cowork', icon: 'Handshake', href: '/cowork' },
    { key: 'documents', labelKey: 'shell.places.documents', labelFallback: 'Documents', icon: 'FileText', href: '/documents' },
    { key: 'projects', labelKey: 'shell.places.projects', labelFallback: 'Projects', icon: 'FolderOpen', href: '/projects' },
] as const satisfies readonly NavSpec[];

/**
 * The phone's own row: the web counts what waits on someone on Cowork, the
 * phone lists Approvals between New chat and Search for whoever takes part in them.
 */
export const APPROVALS_NAV = {
    key: 'approvals', labelKey: 'sidebar.approvals', labelFallback: 'Approvals', icon: 'ShieldCheck', href: '/approvals',
} as const satisfies NavSpec;

export type CoreKey = (typeof CORE_NAV)[number]['key'];
export type SecondaryKey = (typeof SECONDARY_NAV)[number]['key'];

export function coreSpec(key: CoreKey): NavSpec {
    return CORE_NAV.find((row) => row.key === key) as NavSpec;
}

export function secondarySpec(key: SecondaryKey): NavSpec {
    return SECONDARY_NAV.find((row) => row.key === key) as NavSpec;
}

/**
 * How many rows a drawer list draws before its "All …" row takes over. The
 * drawer's header is one un-windowed block above the virtualised chats, so a
 * list in it needs a bound; the web's own Forms flyout stops at five.
 */
export const DRAWER_LIST_CAP = 8;

/** The published apps someone can open, alphabetically (a list should not reshuffle every time someone saves). */
export function publishedApps(apps: readonly StudioAppMeta[]): StudioAppMeta[] {
    return apps
        .filter((app) => app.isPublished)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}
