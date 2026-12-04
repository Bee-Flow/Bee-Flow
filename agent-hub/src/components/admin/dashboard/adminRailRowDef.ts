// The shape of a tab's sections that are rows of the admin dashboard's menu
// (AdminTab.railRows in adminTabs), and of the rows as the rail view model draws
// them: types only, read by the registry, the rail view model (adminRailRows) and
// the menu's pages (adminPages).

import type { LucideIcon } from 'lucide-react';
import type { OrgSectionFacts } from '@/components/admin/organisation/orgSections';
import type { AdminTabGroupId } from './adminTabs';

/** The two top-level blocks of the rail: the organisation, and the whole server (platform admin only). */
export type AdminRailBlock = 'org' | 'instance';

/** What a rail row's gate reads. */
export interface AdminRailGateContext {
    isPlatformAdmin: boolean;
    /** An organisation admin of their home organisation, as the server tests it (utils/adminAccess). */
    isHomeOrgAdmin: boolean;
    /** The chosen organisation's section facts (organisation/orgSections), when the viewer has the Organisation tab. */
    orgFacts: OrgSectionFacts | null;
    /** The Agents hub's sections this viewer gets (agents/agentSections). */
    agentSections: readonly string[];
    /** A licence feature of the install (LicenseContext.hasFeature). */
    hasFeature: (feature: string) => boolean;
    /** The install's REAL tier reaches this one (LicenseContext.hasTier). */
    hasTier: (tier: string) => boolean;
    /**
     * Some organisation on this server is bound to a Nextcloud or came in
     * through the Nextcloud connector (useServerNextcloudFacts); undefined while
     * that is not known, which a platform admin's row reads as yes (fail open).
     */
    hasNextcloudInstances?: boolean;
    /** The viewer may manage the organisation's users (UserManagement's canManageUsers); undefined reads as no. */
    canManageUsers?: boolean;
}

/**
 * A section of a tab that is a row of the rail itself (admin/<tab>/<section>).
 *   row    a top-level row, in `group` of `block`: the tab gives way to its
 *          rows when every row it declares is one (the Organisation tab);
 *   child  a tab of the tab's own page (adminPages): the page frame draws it
 *          under the header.
 */
export interface AdminRailRowDef {
    /** The second address segment; '' for a child that is the tab's own address (admin/<tab>). */
    section: string;
    labelKey: string;
    labelFallback?: string;
    /** The line under the page header (AdminPage), when the row has one. */
    descriptionKey?: string;
    descriptionFallback?: string;
    icon: LucideIcon;
    group: AdminTabGroupId;
    block: AdminRailBlock;
    kind: 'row' | 'child';
    /** Shown only when this answers true; no gate, every viewer of the tab gets the row. */
    gate?: (ctx: AdminRailGateContext) => boolean;
    /** The row's section is about the whole server although it sits in the organisation block (the server mark). */
    serverWide?: boolean;
    /** The row leaves the dashboard chrome (a full-screen tool). */
    escapesChrome?: boolean;
}

/** One row of the rail view model: a page of the menu, or (as a child) one of its tabs. */
export interface AdminRailRowView {
    /** Its path under admin/. */
    id: string;
    label: string;
    /** The one line that says what it is for, when it has one. */
    description?: string;
    icon: LucideIcon;
    serverWide?: boolean;
    /** The row opens a full-screen tool outside the dashboard chrome. */
    escapesChrome?: boolean;
    /** The tabs of this row's page, when it has more than its own address. */
    children?: AdminRailRowView[];
}

/** A group of rows in the order the menu draws them. */
export interface AdminRailGroupView {
    id: AdminTabGroupId;
    /** The group's name, in sentence case. */
    label: string;
    tabs: AdminRailRowView[];
}

/** One side of the rail view model (the organisation, or the whole server) with its groups. */
export interface AdminRailSectionView {
    id: AdminRailBlock;
    groups: readonly AdminRailGroupView[];
}
