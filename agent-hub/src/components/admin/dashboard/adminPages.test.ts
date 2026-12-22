// The admin menu's pages: the rail view model folded into pages with tabs, on
// two sides, with every tab keeping its own gate.
import { describe, expect, it } from 'vitest';
import { orgFacts } from '@/test/organisationHubKit';
import { visibleOrgSections } from '@/components/admin/organisation/orgSections';
import type { TranslateFn } from '@/hooks/useTranslation';
import EN_DEFAULTS from '@/i18n/en-defaults';
import { adminMenuState, foldAdminPages, menuPages, pageMatches, pageOfTab, pagePath, type AdminMenuSide } from './adminPages';
import { adminRailView, visibleRailRows, type RailGateViewer } from './adminRailRows';
import { ADMIN_TABS, type AdminTab } from './adminTabs';

/** The English dictionary, as the screen says it. */
const t = ((key: string, fallback?: string) => (EN_DEFAULTS as Record<string, string>)[key] ?? fallback ?? key) as TranslateFn;
const viewer = (isPlatformAdmin: boolean, over: Partial<RailGateViewer> = {}): RailGateViewer => ({
    isPlatformAdmin, isHomeOrgAdmin: true, canManageHomeShield: true,
    hasFeature: () => true, hasTier: () => true, canManageUsers: true, ...over,
});

/** The menu for these tabs, on these organisation facts. */
function menuFor(list: readonly AdminTab[], over = {}, isPlatformAdmin = false, viewerOver: Partial<RailGateViewer> = {}) {
    const facts = orgFacts(over);
    const rows = visibleRailRows(list, { org: { sections: visibleOrgSections(facts), facts }, viewer: viewer(isPlatformAdmin, viewerOver) });
    const sections = adminRailView({ tabs: list, rows, isPlatformAdmin, t });
    return { sides: foldAdminPages(sections, t), sections, rows };
}

const tabs = (ids: string[]) => ADMIN_TABS.filter(tab => ids.includes(tab.id));
const ORG_ADMIN_TABS = ['organisation', 'people', 'security', 'access', 'compliance', 'monitoring'];
const EVERYTHING = { githubAvailable: true, ncSectionAvailable: true, microsoft365: true, canManageKnowledge: true };

/** Each group of a side as `Group: page labels`. */
function side(sides: readonly AdminMenuSide[], id: 'org' | 'instance') {
    return sides.find(s => s.id === id)?.groups.map(g => `${g.label}: ${g.pages.map(p => p.label).join(', ')}`);
}

const tabIds = (sides: readonly AdminMenuSide[], pageId: string) => menuPages(sides).find(p => p.id === pageId)?.tabs.map(tab => tab.id);

describe('foldAdminPages: the organisation side', () => {
    // Changed on purpose: the organisation's Agents page left the dashboard (agents are built in Studio).
    it('folds the sections of one subject into pages, in the menu order of the contract', () => {
        const { sides } = menuFor(tabs(ORG_ADMIN_TABS), EVERYTHING);
        expect(side(sides, 'org')).toEqual([
            'Workspace: Organisation, People, Projects, Learning Center, Usage & monitoring',
            'AI & agents: Knowledge bases, Chat & models, Meetings, Cowork',
            'Security & access: Access, Security, Privacy & Compliance',
            'Connections: Integrations, MCP, Nextcloud, Microsoft 365, GitHub sync',
        ]);
        expect(sides.map(s => s.id)).toEqual(['org']);
    });

    it('gives each folded page its rows as tabs, a hub its child rows, in order', () => {
        const { sides } = menuFor(tabs(ORG_ADMIN_TABS), EVERYTHING);
        expect(tabIds(sides, 'organisation')).toEqual(['organisation/info', 'organisation/license']);
        expect(tabIds(sides, 'people')).toEqual(['people', 'people/invitations', 'people/groups', 'people/org-roles']);
        expect(tabIds(sides, 'monitoring')).toEqual([
            'monitoring/overview', 'monitoring/adoption', 'monitoring/spend', 'monitoring/feedback', 'monitoring/activity', 'monitoring/terminations',
            'organisation/reports',
        ]);
        expect(tabIds(sides, 'chat-models')).toEqual(['organisation/models', 'organisation/conversations', 'organisation/memory']);
        expect(tabIds(sides, 'org-security')).toEqual(['organisation/auth', 'organisation/encryption']);
        expect(tabIds(sides, 'org-integrations')).toEqual(['organisation/integrations', 'organisation/drive-folders', 'organisation/integration-cache']);
        expect(tabIds(sides, 'org-mcp')).toEqual(['organisation/mcp', 'organisation/mcp-access']);
        expect(tabIds(sides, 'access')).toEqual(['access']);
    });

    it('lists only the tabs a viewer gets: a gated tab drops out of its page', () => {
        const { sides } = menuFor(tabs(ORG_ADMIN_TABS), { mcp: false, automations: false }, false, { canManageUsers: false, hasFeature: () => false });
        expect(tabIds(sides, 'people')).toEqual(['people', 'people/groups', 'people/org-roles']);
        expect(tabIds(sides, 'monitoring')).toEqual(['monitoring/overview', 'organisation/reports']);
        // A folded page whose only tab is left is a page of one tab: no tab row.
        expect(tabIds(sides, 'org-mcp')).toEqual(['organisation/mcp-access']);
        expect(menuPages(sides).find(p => p.id === 'org-mcp')?.label).toBe('MCP');
    });

    it('lists no page that has no tab left', () => {
        const { sides } = menuFor(tabs(['organisation']), { mcp: false }, false);
        const ids = menuPages(sides).map(p => p.id);
        expect(ids).toContain('org-mcp');
        const noMcp = menuFor(tabs(['access']), {}, false);
        expect(menuPages(noMcp.sides).map(p => p.id)).toEqual(['access']);
        expect(menuPages(noMcp.sides).map(p => p.id)).not.toContain('org-mcp');
    });

    it('gives every page a line that says what it is for', () => {
        const { sides } = menuFor(ADMIN_TABS, { ...EVERYTHING, isPlatformAdmin: true }, true);
        const without = menuPages(sides).filter(p => !p.description).map(p => p.id);
        expect(without).toEqual([]);
    });
});

describe('foldAdminPages: nothing lost, nothing invented', () => {
    /** The rows the menu stands for: a row of its own, or each child of a hub row (the hub's page is its children). */
    const leafRows = (sections: ReturnType<typeof menuFor>['sections']) => sections.flatMap(section => section.groups.flatMap(group => group.tabs
        .flatMap(row => (row.children?.length ? row.children : [row]))));

    it.each([
        ['a platform admin with everything', () => menuFor(ADMIN_TABS, { ...EVERYTHING, isPlatformAdmin: true }, true)],
        ['an organisation admin', () => menuFor(tabs(ORG_ADMIN_TABS), EVERYTHING)],
    ])('for %s, every row is a tab of exactly one page, and every tab is a row', (_who, build) => {
        const { sides, sections } = build();
        const rows = leafRows(sections).map(row => row.id);
        const pageTabs = menuPages(sides).flatMap(page => page.tabs.map(tab => tab.id));
        expect(rows.length).toBeGreaterThan(10);
        for (const id of rows) expect(pageTabs.filter(tab => tab === id), id).toHaveLength(1);
        expect([...pageTabs].sort()).toEqual([...rows].sort());
        // A hub's children stay together, on the hub's page.
        for (const row of sections.flatMap(section => section.groups.flatMap(group => group.tabs)).filter(r => r.children?.length)) {
            expect(new Set(row.children!.map(child => pageOfTab(sides, child.id)?.id)).size, row.id).toBe(1);
        }
    });
});

describe('foldAdminPages: the server side', () => {
    it('keeps its groups, with the hubs\' sections as tabs', () => {
        const { sides } = menuFor(ADMIN_TABS, { isPlatformAdmin: true }, true);
        expect(side(sides, 'instance')).toEqual([
            'AI & agents: AI configuration, System agents',
            'Identity & access: Organisations, Roles & permissions, Sign-in & SSO, Guardrail library',
            'Connections: Platform services, MCP servers, Nextcloud instances',
            'Platform: Licence & features, Modules, Server settings, MCP access, Appearance, Languages',
            'Operations: Support inbox, Subscriptions',
            'Website: Product Website, Website Analytics, Release Notes',
        ]);
        expect(tabIds(sides, 'roles')).toEqual(['roles', 'roles/permissions']);
        expect(tabIds(sides, 'licenses')).toEqual(['licenses/server', 'licenses/features']);
        expect(tabIds(sides, 'access')).toEqual(['access', 'access/ceiling']);
    });

    it('opens a page on its first tab, and finds the page of any tab', () => {
        const { sides } = menuFor(ADMIN_TABS, { isPlatformAdmin: true }, true);
        const licence = pageOfTab(sides, 'licenses/features');
        expect(licence?.id).toBe('licenses');
        expect(licence && pagePath(licence)).toBe('licenses/server');
        expect(pageOfTab(sides, 'nowhere')).toBeUndefined();
    });
});

describe('adminMenuState: the page on screen', () => {
    it('names the page, and the current tab\'s description under it', () => {
        const { sides, sections, rows } = menuFor(tabs(ORG_ADMIN_TABS), EVERYTHING);
        const state = adminMenuState({ sides, sections, rows, activeTab: 'organisation', section: 'encryption', t });
        expect(state.activeRow).toBe('organisation/encryption');
        expect(state.page?.id).toBe('org-security');
        expect(state.side).toBe('org');
        expect(state.heading).toEqual({ title: 'Security', description: "How the organisation's data is encrypted, and who holds the keys." });
    });

    it('opens a page of tabs on the tab the address names, its first tab without one', () => {
        const { sides, sections, rows } = menuFor(tabs(ORG_ADMIN_TABS), EVERYTHING);
        expect(adminMenuState({ sides, sections, rows, activeTab: 'people', section: 'invitations', t }).activeRow).toBe('people/invitations');
        expect(adminMenuState({ sides, sections, rows, activeTab: 'people', section: '', t }).activeRow).toBe('people');
        expect(adminMenuState({ sides, sections, rows, activeTab: 'monitoring', section: '', t }).activeRow).toBe('monitoring/overview');
    });

    it('heads a row the menu does not list with its own name, on no page', () => {
        const { sides, sections, rows } = menuFor(tabs(ORG_ADMIN_TABS), { githubAvailable: false });
        const state = adminMenuState({ sides, sections, rows, activeTab: 'organisation', section: 'github-sync', t });
        expect(state.page).toBeNull();
        expect(state.heading.title).toBe('GitHub sync');
    });

    it('puts a server page on the server side', () => {
        const { sides, sections, rows } = menuFor(ADMIN_TABS, { isPlatformAdmin: true }, true);
        expect(adminMenuState({ sides, sections, rows, activeTab: 'modules', section: '', t }).side).toBe('instance');
    });
});

describe('pageMatches', () => {
    it('finds a page by its name, its line or a tab, whatever the case and accents', () => {
        const { sides } = menuFor(tabs(ORG_ADMIN_TABS), EVERYTHING);
        const people = menuPages(sides).find(p => p.id === 'people');
        if (!people) throw new Error('no People page');
        expect(pageMatches(people, 'peop')).toBe(true);
        expect(pageMatches(people, 'INVITATIONS')).toBe(true);
        expect(pageMatches(people, 'members')).toBe(true);
        expect(pageMatches(people, 'encryption')).toBe(false);
        expect(pageMatches(people, '  ')).toBe(true);
    });
});
