// The admin menu as pages with tabs, on two sides (the organisation, the whole
// server): the rail view model (adminRailRows) folded into what the menu, the
// page frame, the overview and the search show. Pure: the gates stay where
// they are (adminTabs, adminTabRows, organisation/orgSections); this only
// re-groups the rows they leave.
//   - a row with child rows is a page whose tabs are its children;
//   - a row without is a page of one tab, itself;
//   - the rows a fold (ADMIN_PAGE_FOLDS) names are one page, their tabs in the
//     fold's order. Each tab keeps its gate and its address: a page lists the
//     tabs this viewer gets, and a page with none is not listed.
// A page's address is its first tab's; a tab's id is its path under admin/.

import { Activity, Building2, Link2, Lock, MessagesSquare, Plug, ShieldCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { TranslateFn } from '@/hooks/useTranslation';
import { activeRailRow, adminRowHeading, type VisibleRailRows } from './adminRailRows';
import type { AdminRailBlock, AdminRailRowView, AdminRailSectionView } from './adminRailRowDef';
import { ADMIN_TAB_GROUPS, type AdminTabGroupId } from './adminTabs';

/** One tab of a page: a row of the rail view model. */
export interface AdminPageTab {
    /** Its path under admin/. */
    id: string;
    label: string;
    description?: string;
    icon: LucideIcon;
    /** The tab opens a full-screen tool outside the dashboard chrome. */
    escapesChrome?: boolean;
}

export interface AdminMenuPage {
    id: string;
    label: string;
    /** The one line that says what the page is for (the overview's tiles, the search). */
    description?: string;
    icon: LucideIcon;
    side: AdminRailBlock;
    group: AdminTabGroupId;
    /** The tabs this viewer gets, in order; never empty. */
    tabs: readonly AdminPageTab[];
}

export interface AdminMenuGroup {
    id: AdminTabGroupId;
    label: string;
    pages: readonly AdminMenuPage[];
}

export interface AdminMenuSide {
    id: AdminRailBlock;
    groups: readonly AdminMenuGroup[];
}

/** Rows that are sections of one subject, folded into one page with tabs. */
interface PageFold {
    id: string;
    side: AdminRailBlock;
    group: AdminTabGroupId;
    labelKey: string;
    labelFallback: string;
    descriptionKey: string;
    descriptionFallback: string;
    icon: LucideIcon;
    /** The rows, in tab order; a row with child rows brings its children. */
    rows: readonly string[];
    requiresBoth?: boolean;
}

const ADMIN_PAGE_FOLDS: readonly PageFold[] = [
    {
        id: 'organisation', side: 'org', group: 'organisation', labelKey: 'settings.organisation', labelFallback: 'Organisation',
        descriptionKey: 'admin_shell.page_organisation_desc', descriptionFallback: "The organisation's details, and its plan and seats.",
        icon: Building2, rows: ['organisation/info', 'organisation/license'],
    },
    {
        id: 'monitoring', side: 'org', group: 'organisation', labelKey: 'admin_nav.monitoring', labelFallback: 'Usage & monitoring',
        descriptionKey: 'admin_shell.page_usage_desc', descriptionFallback: 'How the organisation uses AI, what it costs, and the problems members reported.',
        icon: Activity, rows: ['monitoring', 'organisation/reports'],
    },
    {
        id: 'chat-models', side: 'org', group: 'ai', labelKey: 'admin_shell.page_chat_models', labelFallback: 'Chat & models',
        descriptionKey: 'admin_shell.page_chat_models_desc', descriptionFallback: 'The models members may use, how long conversations are handled, and what the AI remembers.',
        icon: MessagesSquare, rows: ['organisation/models', 'organisation/conversations', 'organisation/memory'],
    },
    {
        id: 'org-security', side: 'org', group: 'security', labelKey: 'admin.tab_security', labelFallback: 'Security',
        descriptionKey: 'admin_shell.page_security_desc', descriptionFallback: "How members sign in, and how the organisation's data is encrypted.",
        icon: Lock, rows: ['organisation/auth', 'organisation/encryption'],
    },
    {
        id: 'privacy-compliance', side: 'org', group: 'security',
        labelKey: 'admin_shell.privacy_compliance', labelFallback: 'Privacy & Compliance',
        descriptionKey: 'admin_shell.privacy_compliance_desc', descriptionFallback: 'Review compliance findings and manage how sensitive data is protected.',
        icon: ShieldCheck, rows: ['compliance', 'security/guardrails'], requiresBoth: true,
    },
    {
        id: 'org-integrations', side: 'org', group: 'connections', labelKey: 'admin_shell.page_integrations', labelFallback: 'Integrations',
        descriptionKey: 'admin_shell.page_integrations_desc', descriptionFallback: 'Which integrations the organisation has, the folders people may see, and answers reused by automations.',
        icon: Link2, rows: ['organisation/integrations', 'organisation/drive-folders', 'organisation/integration-cache'],
    },
    {
        id: 'org-mcp', side: 'org', group: 'connections', labelKey: 'admin_shell.page_mcp', labelFallback: 'MCP',
        descriptionKey: 'admin_shell.page_mcp_desc', descriptionFallback: "The MCP servers the organisation's agents use, and the outside AI clients that may reach its data.",
        icon: Plug, rows: ['organisation/mcp', 'organisation/mcp-access'],
    },
];

/** The line of a page whose row has none of its own. */
const PAGE_DESCRIPTIONS: Readonly<Record<string, { key: string; fallback: string }>> = {
    'ai-config': { key: 'admin_shell.page_ai_config_desc', fallback: 'The AI providers, models, search and chat settings of this server.' },
    integrations: { key: 'admin_shell.page_platform_services_desc', fallback: 'The services this server uses for every organisation: email, transcription and outside keys.' },
    licenses: { key: 'admin_shell.page_licence_desc', fallback: 'The licence of this server, and the features switched on for everyone.' },
    appearance: { key: 'admin_shell.page_appearance_desc', fallback: 'How this server looks, and the icon sets people can choose from.' },
    'product-website': { key: 'admin_shell.page_product_website_desc', fallback: 'Build and edit the product website.' },
};

/** The organisation side in menu order (by page id); a page not listed follows these in rail order. */
const ORG_PAGE_ORDER: readonly string[] = [
    'organisation', 'people', 'organisation/projects', 'organisation/academy', 'monitoring',
    'organisation/knowledge-bases', 'chat-models', 'organisation/meeting-notes', 'organisation/cowork',
    'access', 'org-security', 'privacy-compliance', 'security/guardrails', 'compliance',
    'org-integrations', 'org-mcp', 'organisation/nextcloud-sync', 'organisation/azure', 'organisation/github-sync',
];

function tabOf(row: AdminRailRowView): AdminPageTab {
    return {
        id: row.id, label: row.label, icon: row.icon,
        ...(row.description ? { description: row.description } : {}), ...(row.escapesChrome ? { escapesChrome: true } : {}),
    };
}

/** The page a row is on its own: its children as tabs, or itself. */
function pageOfRow(row: AdminRailRowView, side: AdminRailBlock, group: AdminTabGroupId, t: TranslateFn): AdminMenuPage {
    const own = Object.hasOwn(PAGE_DESCRIPTIONS, row.id) ? PAGE_DESCRIPTIONS[row.id] : null;
    const description = row.description ?? (own ? t(own.key, own.fallback) : undefined);
    return {
        id: row.id, label: row.label, icon: row.icon, side, group,
        tabs: row.children?.length ? row.children.map(tabOf) : [tabOf(row)],
        ...(description ? { description } : {}),
    };
}

/** The pages of one side, before the folds, each with the row it came from. */
function rowPages(section: AdminRailSectionView, t: TranslateFn): { rowId: string; page: AdminMenuPage }[] {
    return section.groups.flatMap(group => group.tabs.map(row => ({ rowId: row.id, page: pageOfRow(row, section.id, group.id, t) })));
}

/** Applies the folds of a side: the rows of each become one page, the rest stay. */
function foldPages(side: AdminRailBlock, pages: { rowId: string; page: AdminMenuPage }[], t: TranslateFn, sameOrganisation: boolean): AdminMenuPage[] {
    let rest = pages;
    const folded: AdminMenuPage[] = [];
    for (const fold of ADMIN_PAGE_FOLDS.filter(f => f.side === side)) {
        const members = fold.rows.flatMap(id => rest.filter(p => p.rowId === id));
        if (!members.length || (fold.requiresBoth && (!sameOrganisation || members.length !== fold.rows.length))) continue;
        rest = rest.filter(p => !members.includes(p));
        folded.push({
            id: fold.id, label: t(fold.labelKey, fold.labelFallback), description: t(fold.descriptionKey, fold.descriptionFallback),
            icon: fold.icon, side, group: fold.group, tabs: members.flatMap(m => m.page.tabs),
        });
    }
    // A fold takes the place of its first row, so the rail order holds until ORG_PAGE_ORDER says otherwise.
    const firstRow = (page: AdminMenuPage) => pages.findIndex(p => p.page.id === page.id || page.tabs.some(tab => p.page.tabs.includes(tab)));
    return [...rest.map(p => p.page), ...folded].sort((a, b) => firstRow(a) - firstRow(b));
}

function pageRank(id: string): number {
    const at = ORG_PAGE_ORDER.indexOf(id);
    return at === -1 ? ORG_PAGE_ORDER.length : at;
}

/** The menu: the rail view model's sides as groups of pages, in menu order; empty groups left out. */
export function foldAdminPages(sections: readonly AdminRailSectionView[], t: TranslateFn, sameOrganisation = true): AdminMenuSide[] {
    return sections.map(section => {
        const pages = foldPages(section.id, rowPages(section, t), t, sameOrganisation);
        const ordered = section.id === 'org' ? [...pages].sort((a, b) => pageRank(a.id) - pageRank(b.id)) : pages;
        const groups = ADMIN_TAB_GROUPS
            .map(group => ({ id: group.id, label: t(group.labelKey, group.labelFallback), pages: ordered.filter(p => p.group === group.id) }))
            .filter(group => group.pages.length > 0);
        return { id: section.id, groups };
    }).filter(side => side.groups.length > 0);
}

/** Every page of the menu, side by side, in menu order. */
export function menuPages(sides: readonly AdminMenuSide[]): AdminMenuPage[] {
    return sides.flatMap(side => side.groups.flatMap(group => group.pages));
}

/** The page that holds tab `tabId`, if the menu has it. */
export function pageOfTab(sides: readonly AdminMenuSide[], tabId: string): AdminMenuPage | undefined {
    return menuPages(sides).find(page => page.tabs.some(tab => tab.id === tabId));
}

/** The address a page opens under admin/: its first tab's. */
export function pagePath(page: AdminMenuPage): string {
    return page.tabs[0].id;
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

/** Does the page answer a filter: its name, its line or one of its tabs? An empty filter keeps every page. */
export function pageMatches(page: AdminMenuPage, query: string): boolean {
    const q = norm(query);
    if (!q) return true;
    return [page.label, page.description ?? '', ...page.tabs.map(tab => tab.label)].some(text => norm(text).includes(q));
}

/** What the page frame and the menu show for the address. */
export interface AdminMenuState {
    /** The row the address opens (adminRailRows activeRailRow): the current tab's id. */
    activeRow: string;
    /** The page that holds it; null for a row the menu does not list (refused, or not available to this viewer). */
    page: AdminMenuPage | null;
    /** The side the page is on; the organisation side when there is no page. */
    side: AdminRailBlock;
    /** The page header: the page's name (else the row's own), and the current tab's description. */
    heading: { title: string; description?: string };
}

interface MenuStateInput {
    sides: readonly AdminMenuSide[];
    sections: readonly AdminRailSectionView[];
    rows: VisibleRailRows;
    activeTab: string;
    /** The section the (resolved) address names. */
    section: string;
    t: TranslateFn;
}

export function adminMenuState({ sides, sections, rows, activeTab, section, t }: MenuStateInput): AdminMenuState {
    const activeRow = activeRailRow(activeTab, section, rows);
    const page = pageOfTab(sides, activeRow) ?? null;
    const row = adminRowHeading(sections, activeRow, t, t('admin.dashboard_title', 'Admin Dashboard'));
    const heading = { title: page?.label ?? row.label, ...(row.description ? { description: row.description } : {}) };
    return { activeRow, page, side: page?.side ?? 'org', heading };
}
