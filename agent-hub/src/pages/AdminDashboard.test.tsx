import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminDashboard from './AdminDashboard';
import EntitlementsContext, { type EntitlementsValue } from '@/components/licensing/EntitlementsContext';
import LicenseContext from '@/components/licensing/LicenseContext';
import { withQueryClient } from '@/test/queryWrapper';
import { availabilityAnswer, availabilityOrgOf } from '@/test/organisationHubKit';
import { withAdminMenuSlot } from '@/test/adminMenuSlotKit';
import { setCurrentUser } from '@/utils/scopedStorage';

type LicenseValue = React.ComponentProps<typeof LicenseContext.Provider>['value'];

const superAdmin = { id: 'u1', isAdmin: true, role: 'admin', permissions: ['all'] };
const securityAdmin = { id: 'u2', isAdmin: false, role: 'user', permissions: ['admin_security'] };
const nobody = { id: 'u3', isAdmin: false, role: 'user', permissions: [] };

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/** The organisations GET /auth/organizations lists (the Nextcloud instances page reads them); none by default. */
let serverOrgs: object[] = [];

beforeEach(() => {
    serverOrgs = [];
    // The dashboard remembers the last licence answer of this tab (useSteadyLicenceTier), per signed-in person.
    window.sessionStorage.clear();
    setCurrentUser(null);
    // Every panel the tests open reads from the server; an empty answer is enough here,
    // except the chosen organisation's integration availability, which the menu's pages
    // read: this organisation has no Learning Center, meeting notes or GitHub.
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
        const orgId = availabilityOrgOf(String(url));
        if (orgId) return json(availabilityAnswer({ orgId, off: ['learningCenter', 'meetingNotes', 'github'] }));
        return String(url).endsWith('/auth/organizations') ? json(serverOrgs) : json({});
    }));
});

function renderDashboard({ user = superAdmin, seg1, seg2, license = {}, capabilities = [], shieldOrg = null, manageOrg, degraded = false }: { shieldOrg?: string | null; manageOrg?: string | null; degraded?: boolean; user?: object; seg1?: string; seg2?: string; license?: Partial<LicenseValue>; capabilities?: string[] } = {}) {
    const onNavigate = vi.fn();
    const onBack = vi.fn();
    const afterSelect = vi.fn();
    const value = { tier: 'community', deploymentMode: 'self-hosted', serverOverride: false, hasTier: () => false, hasFeature: () => false, ...license } as LicenseValue;
    const entitlements = { loading: false, degraded, privacyShieldOrgId: shieldOrg, privacyShieldManageOrgId: manageOrg, error: null, can: (id: string) => capabilities.includes(id), inCeiling: (id: string) => capabilities.includes(id) } as EntitlementsValue;
    render(withQueryClient(
        <EntitlementsContext.Provider value={entitlements}>
            <LicenseContext.Provider value={value}>
                {withAdminMenuSlot(<AdminDashboard user={user as never} onBack={onBack} onNavigate={onNavigate} adminPath={{ seg1, seg2 }} />, afterSelect)}
            </LicenseContext.Provider>
        </EntitlementsContext.Provider>,
    ));
    return { onNavigate, onBack, afterSelect };
}

/** The menu, in the sidebar's admin panel (the dashboard puts it there). */
const menu = () => within(screen.getByTestId('admin-rail')).getByRole('navigation', { name: 'Admin Dashboard' });
/** The pages the menu lists on the side it shows, by name (the overview row left out). */
const pageNames = () => within(menu()).getAllByRole('link').map(a => a.textContent?.trim()).filter(name => name !== 'Overview');
const header = () => screen.getByTestId('admin-page-header');

describe('AdminDashboard: the menu', () => {
    // Changed on purpose (admin redesign): pages on two sides; a hub's sections are the page's tabs.
    it('lists only the pages a community self-hosted platform admin may open, on the side of the page on screen', async () => {
        const user = userEvent.setup();
        renderDashboard({ seg1: 'licenses' });
        const nav = within(menu());
        expect(nav.getByRole('radio', { name: 'Server' })).toHaveAttribute('aria-checked', 'true');
        // The Nextcloud instances page goes once the organisations say none has a Nextcloud.
        await waitFor(() => expect(nav.queryByRole('link', { name: 'Nextcloud instances' })).not.toBeInTheDocument());
        expect(pageNames()).toEqual([
            'AI configuration', 'Organisations', 'Roles & permissions', 'Sign-in & SSO',
            'Platform services', 'MCP servers', 'Licence & features', 'Modules', 'Server settings', 'MCP access', 'Languages',
        ]);
        expect(nav.getByRole('link', { name: 'MCP access' })).toHaveAttribute('href', expect.stringContaining('/admin/server-mcp-access'));
        expect(nav.getByRole('link', { name: 'Server settings' })).toHaveAttribute('href', expect.stringContaining('/admin/server-settings'));
        expect(nav.getByRole('link', { name: 'Platform services' })).toHaveAttribute('href', expect.stringContaining('/admin/integrations'));
        // Enterprise-only and cloud-only pages stay hidden, even from the operator.
        for (const name of ['Subscriptions', 'Product Website', 'Release Notes', 'Guardrail library', 'Appearance']) {
            expect(nav.queryByRole('link', { name })).not.toBeInTheDocument();
        }
        expect(nav.queryByText('Website')).not.toBeInTheDocument();
        // The switch shows the other side without leaving the page.
        await user.click(nav.getByRole('radio', { name: 'Organisation' }));
        for (const name of ['Organisation', 'People', 'Access', 'Privacy Shield', 'Usage & monitoring']) {
            expect(nav.getByRole('link', { name })).toBeInTheDocument();
        }
        expect(nav.getByRole('link', { name: 'Integrations' })).toHaveAttribute('href', expect.stringContaining('/admin/organisation/integrations'));
        for (const name of ['Agents', 'Compliance']) expect(nav.queryByRole('link', { name })).not.toBeInTheDocument();
        expect(nav.getByText('Security & access')).toBeInTheDocument();
        expect(screen.getByTestId('admin-tab-licenses')).toBeInTheDocument();
    });

    it('shows the enterprise and cloud pages on an enterprise cloud install', async () => {
        const user = userEvent.setup();
        renderDashboard({ seg1: 'licenses', license: { tier: 'enterprise', deploymentMode: 'cloud' }, capabilities: ['compliance_hub_gdpr'] });
        const nav = within(menu());
        for (const name of ['Subscriptions', 'Release Notes']) expect(nav.getByRole('link', { name })).toBeInTheDocument();
        // The builder leaves the dashboard chrome: its row says so.
        const website = nav.getByRole('link', { name: 'Product Website Opens full screen' });
        expect(within(website).getByTestId('admin-rail-full-screen')).toBeInTheDocument();
        expect(nav.getByText('Website')).toBeInTheDocument();
        expect(nav.getByRole('link', { name: 'System agents' })).toBeInTheDocument();
        await user.click(nav.getByRole('radio', { name: 'Organisation' }));
        expect(nav.getByRole('link', { name: 'Compliance' })).toBeInTheDocument();
        // Changed on purpose: the organisation's agents are built in Studio; the dashboard has no Agents page.
        expect(nav.queryByRole('link', { name: 'Agents' })).not.toBeInTheDocument();
    });

    // Compliance follows the capability, as Settings did: the plan name is not the rule.
    it('offers Compliance on the capability, below Enterprise, and not without it', () => {
        renderDashboard({ seg1: 'people', capabilities: ['compliance_hub_gdpr'] });
        expect(within(menu()).getByRole('link', { name: 'Compliance' })).toBeInTheDocument();
    });

    it('hides Compliance on an Enterprise plan that lacks the capability', () => {
        renderDashboard({ seg1: 'people', license: { tier: 'enterprise', deploymentMode: 'cloud' } });
        expect(within(menu()).queryByRole('link', { name: 'Compliance' })).not.toBeInTheDocument();
    });

    // Changed on purpose (admin redesign): no switch for anyone but a platform admin; the organisation's name instead.
    it('shows an org admin only the pages their permission opens', () => {
        renderDashboard({ user: securityAdmin, seg1: 'licenses', license: { tier: 'enterprise', deploymentMode: 'cloud' } });
        expect(pageNames()).toEqual(['People', 'Access']);
        expect(within(menu()).queryByRole('radiogroup')).not.toBeInTheDocument();
    });

    it('marks the page from the URL as current and renders its panel', () => {
        renderDashboard({ seg1: 'modules' });
        expect(within(menu()).getByRole('link', { name: 'Modules' })).toHaveAttribute('aria-current', 'page');
        expect(within(menu()).getByRole('link', { name: 'Licence & features' })).not.toHaveAttribute('aria-current');
        expect(screen.getByTestId('admin-tab-modules')).toBeInTheDocument();
    });

    it('navigates to admin/<page> when a menu row is clicked', async () => {
        const user = userEvent.setup();
        const { onNavigate } = renderDashboard({ seg1: 'licenses' });
        await user.click(within(menu()).getByRole('link', { name: 'Modules' }));
        expect(onNavigate).toHaveBeenCalledWith('admin/modules');
    });

    // Changed on purpose (shell integration): the menu is in the sidebar's panel, not in a column and a drawer of the
    // dashboard's own; the way back is the Chat half of the sidebar's switch (Sidebar.admin.test.tsx).
    it('puts its menu in the sidebar\'s slot, not in the page, and closes the sidebar\'s drawer after a choice', async () => {
        const user = userEvent.setup();
        const { onNavigate, afterSelect } = renderDashboard({ seg1: 'licenses' });
        expect(within(screen.getByTestId('admin-dashboard')).queryByRole('navigation', { name: 'Admin Dashboard' })).not.toBeInTheDocument();
        expect(within(screen.getByTestId('admin-rail')).queryByRole('status')).not.toBeInTheDocument();
        await user.click(within(menu()).getByRole('link', { name: 'Languages' }));
        expect(onNavigate).toHaveBeenCalledWith('admin/languages');
        expect(afterSelect).toHaveBeenCalled();
    });

    it('refuses the whole dashboard to a user without any admin permission', async () => {
        const user = userEvent.setup();
        const { onBack } = renderDashboard({ user: nobody });
        expect(screen.getByRole('heading', { name: 'Access Denied' })).toBeInTheDocument();
        expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
        expect(screen.queryByTestId('admin-menu')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Go Back' }));
        expect(onBack).toHaveBeenCalled();
    });

    it('tells a member of an organisation without a plan whom to ask, on the licence page the gate sends them to', () => {
        renderDashboard({ user: nobody, seg1: 'organisation', seg2: 'license', license: { deploymentMode: 'cloud' } });
        expect(screen.getByTestId('admin-access-denied-no-plan')).toHaveTextContent('Ask an administrator of your organisation');
        expect(screen.queryByRole('heading', { name: 'Access Denied' })).not.toBeInTheDocument();
    });
});

describe('AdminDashboard: the page frame', () => {
    // Changed on purpose (admin redesign): the page's name is the one h1; its sections are tabs; the tab's line under them.
    it('heads a page with its name, its tabs and the current tab\'s description, at the width of the page', () => {
        renderDashboard({ seg1: 'licenses', seg2: 'server' });
        expect(within(header()).getByRole('heading', { level: 1, name: 'Licence & features' })).toBeInTheDocument();
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
        const tabs = within(screen.getByTestId('admin-page-tabs'));
        expect(tabs.getByRole('tab', { name: 'Server licence' })).toHaveAttribute('aria-selected', 'true');
        expect(tabs.getByRole('tab', { name: 'Feature switches' })).toHaveAttribute('aria-selected', 'false');
        expect(screen.getByTestId('admin-page-description')).toHaveTextContent('The licence key of this server and what it includes.');
        expect(screen.getByTestId('admin-tab-licenses').querySelector('[data-admin-page-width]')).toHaveAttribute('data-admin-page-width', 'settings');
    });

    it('goes to a tab\'s address when a tab is chosen', async () => {
        const user = userEvent.setup();
        const { onNavigate } = renderDashboard({ seg1: 'licenses' });
        await user.click(within(screen.getByTestId('admin-page-tabs')).getByRole('tab', { name: 'Feature switches' }));
        expect(onNavigate).toHaveBeenCalledWith('admin/licenses/features');
    });

    // Changed on purpose (wave 3): the feature switches open on their own note, so the tab adds no description that repeats it.
    it('says what the feature switches do once', () => {
        renderDashboard({ seg1: 'licenses', seg2: 'features' });
        const tab = screen.getByTestId('admin-tab-licenses');
        expect(within(screen.getByTestId('admin-page-tabs')).getByRole('tab', { name: 'Feature switches' })).toHaveAttribute('aria-selected', 'true');
        expect(tab.textContent?.split('Switch platform features on or off for everyone on this server.')).toHaveLength(2);
    });

    it('heads a tool that fills the pane too, above the tool, and draws no tabs for a page of one', () => {
        renderDashboard({ seg1: 'languages' });
        const tab = screen.getByTestId('admin-tab-languages');
        expect(within(within(tab).getByTestId('admin-page-header')).getByRole('heading', { level: 1, name: 'Languages' })).toBeInTheDocument();
        expect(tab.querySelector('[data-admin-page-width]')).toHaveAttribute('data-admin-page-width', 'fill');
        expect(screen.queryByTestId('admin-page-tabs')).not.toBeInTheDocument();
    });

    // The hubs whose sections render the body only (no padding of their own): the frame holds them.
    it.each([
        ['ai-config', 'retrieval', 'settings'],
        ['ai-config', 'providers', 'wide'],
        ['security', 'sso', 'settings'],
        ['access', 'grants', 'wide'],
    ])('frames the %s/%s page at the %s width', (seg1, seg2, width) => {
        renderDashboard({ seg1, seg2 });
        const page = screen.getByTestId(`admin-tab-${seg1}`).querySelector('[data-admin-page-width]');
        expect(page).toHaveAttribute('data-admin-page-width', width);
        expect(within(screen.getByTestId(`admin-tab-${seg1}`)).getByTestId('admin-page-content')).toBeInTheDocument();
    });

    // Changed on purpose (admin redesign): Access's strip is the page's tabs.
    it('draws Access\'s sections as the page\'s tabs, with no strip of the panel\'s own', () => {
        renderDashboard({ seg1: 'access', seg2: 'ceiling' });
        const tabs = within(screen.getByTestId('admin-page-tabs'));
        expect(tabs.getAllByRole('tab')).toHaveLength(2);
        expect(tabs.getAllByRole('tab')[1]).toHaveAttribute('aria-selected', 'true');
        expect(screen.getAllByRole('tablist')).toHaveLength(1);
    });

    // Changed on purpose (wave 4, admin redesign): Subscriptions' sections are its page's tabs.
    it('draws the Subscriptions sections as tabs, with no second column in the pane', () => {
        renderDashboard({ seg1: 'subscriptions', seg2: 'audit', license: { deploymentMode: 'cloud' } });
        const tabs = within(screen.getByTestId('admin-page-tabs'));
        expect(tabs.getByRole('tab', { name: 'Audit' })).toHaveAttribute('aria-selected', 'true');
        expect(tabs.getByRole('tab', { name: 'Plans' })).toBeInTheDocument();
        const pane = within(screen.getByTestId('admin-tab-subscriptions'));
        // The page header's own breadcrumb is the pane's only navigation.
        expect(pane.queryAllByRole('navigation').map(nav => nav.getAttribute('aria-label'))).toEqual(['Breadcrumb']);
        expect(within(pane.getByTestId('admin-page-header')).getByRole('heading', { level: 1, name: 'Subscriptions' })).toBeInTheDocument();
    });
});

describe('AdminDashboard: the overview', () => {
    it('opens the overview on the bare address, both sides for a platform admin, a tile going to its page', async () => {
        const user = userEvent.setup();
        const { onNavigate } = renderDashboard();
        expect(within(menu()).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
        const overview = within(screen.getByTestId('admin-overview'));
        expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
        expect(overview.getByRole('heading', { level: 2, name: 'Server' })).toBeInTheDocument();
        await user.click(overview.getByTestId('admin-tile-modules'));
        expect(onNavigate).toHaveBeenCalledWith('admin/modules');
    });

    it('takes a viewer with one page straight to it', () => {
        renderDashboard({ user: { id: 'u6', isAdmin: false, role: 'user', permissions: ['admin_monitoring'] } });
        expect(screen.queryByTestId('admin-overview')).not.toBeInTheDocument();
        expect(screen.getByTestId('admin-tab-monitoring')).toBeInTheDocument();
        expect(within(menu()).getByRole('link', { name: 'Usage & monitoring' })).toHaveAttribute('aria-current', 'page');
    });
});

describe('AdminDashboard scope groups', () => {
    const orgAdmin = {
        id: 'u4', isAdmin: false, role: 'user', orgRole: 'org_admin', organizationId: 'org-1',
        permissions: ['org_admin', 'admin_agents', 'admin_ai_config', 'admin_security', 'admin_monitoring', 'admin_compliance', 'manage_users'],
    };
    const enterprise = { tier: 'enterprise', deploymentMode: 'self-hosted' } as const;
    const COMPLIANCE = ['compliance_hub_gdpr'];
    const home = { ...orgAdmin, isHomeOrgAdmin: true };
    it.each([
        { shieldOrg: null, capabilities: [], expected: [] },
        { shieldOrg: 'org-1', capabilities: [], expected: ['Privacy Shield'] },
        { shieldOrg: 'org-2', capabilities: COMPLIANCE, expected: ['Compliance'] },
        { shieldOrg: 'org-1', capabilities: COMPLIANCE, expected: ['Privacy & Compliance'] },
    ])('only lists the active products for this home organisation ($expected)', ({ shieldOrg, capabilities, expected }) => {
        renderDashboard({ user: home, seg1: 'people', license: enterprise, capabilities, shieldOrg });
        expect(pageNames().filter(title => /Privacy|Compliance/.test(title || ''))).toEqual(expected);
    });

    it('keeps the active tab and both original links when the products are together', async () => {
        const { onNavigate } = renderDashboard({
            user: home, seg1: 'security', seg2: 'guardrails', license: enterprise, capabilities: COMPLIANCE, shieldOrg: 'org-1',
        });
        expect(within(header()).getByRole('heading', { name: 'Privacy & Compliance' })).toBeVisible();
        const tabs = within(header());
        expect(tabs.getByRole('tab', { name: 'Privacy Shield' })).toHaveAttribute('aria-selected', 'true');
        await userEvent.click(tabs.getByRole('tab', { name: 'Compliance' }));
        expect(onNavigate).toHaveBeenCalledWith('admin/compliance');
    });

    it('keeps the editor next to Compliance when protection is off at the verified home organisation', async () => {
        const { onNavigate } = renderDashboard({
            user: home, seg1: 'compliance', license: enterprise, capabilities: COMPLIANCE, manageOrg: 'org-1',
        });
        await userEvent.click(within(header()).getByRole('tab', { name: 'Privacy Shield' }));
        expect(onNavigate).toHaveBeenCalledWith('admin/security/guardrails');
    });

    it.each([
        { manageOrg: 'org-2', shieldOrg: null, user: home },
        { manageOrg: 'org-1', shieldOrg: null, user: orgAdmin },
        { manageOrg: null, shieldOrg: 'org-1', user: home },
    ])('refuses management outside the verified admin scope (%j)', ({ manageOrg, shieldOrg, user }) => {
        renderDashboard({ user, seg1: 'people', license: enterprise, capabilities: COMPLIANCE, manageOrg, shieldOrg });
        expect(pageNames().filter(title => /Privacy|Compliance/.test(title || ''))).toEqual(['Compliance']);
    });

    it('hides both destinations on a failed entitlement read, including the shield deep link', () => {
        renderDashboard({ user: home, seg1: 'security', seg2: 'guardrails', capabilities: COMPLIANCE, shieldOrg: 'org-1', degraded: true });
        expect(pageNames().filter(title => /Privacy|Compliance/.test(title || ''))).toEqual([]);
        expect(screen.queryByTestId('security-row')).not.toBeInTheDocument();
        expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('org-privacy-shield'))).toBe(false);
    });


    it('gives a platform admin both sides: the organisation and the whole server', async () => {
        const user = userEvent.setup();
        renderDashboard({ license: { ...enterprise, hasTier: () => true }, capabilities: COMPLIANCE });
        const nav = within(menu());
        // Changed on purpose (wave 3): the Nextcloud instances page goes once the organisations say none has a Nextcloud.
        await waitFor(() => expect(screen.queryByText('Nextcloud instances')).not.toBeInTheDocument());
        // With "All organisations" chosen there is no organisation to read: a platform admin's pages fail open.
        // Changed on purpose (admin redesign): the folded pages of the contract's menu.
        // Changed on purpose: the organisation's Agents page left the dashboard (agents are built in Studio).
        expect(nav.getByRole('radio', { name: 'Organisation' })).toHaveAttribute('aria-checked', 'true');
        expect(pageNames()).toEqual([
            'Organisation', 'People', 'Projects', 'Learning Center', 'Usage & monitoring',
            'Knowledge bases', 'Chat & models', 'Meetings', 'Cowork',
            'Access', 'Security', 'Privacy Shield', 'Compliance',
            'Integrations', 'MCP', 'Nextcloud', 'Microsoft 365', 'GitHub sync',
        ]);
        await user.click(nav.getByRole('radio', { name: 'Server' }));
        expect(pageNames()).toEqual([
            'AI configuration', 'System agents',
            'Organisations', 'Roles & permissions', 'Sign-in & SSO', 'Guardrail library',
            'Platform services', 'MCP servers',
            'Licence & features', 'Modules', 'Server settings', 'MCP access', 'Appearance', 'Languages',
            'Support inbox',
        ]);
    });

    it('draws Nextcloud instances once an organisation on the server has a Nextcloud', async () => {
        serverOrgs = [{ id: 'org-a', name: 'Org A' }, { id: 'org-b', name: 'Org B', nc_instance_id: 'nc-1' }];
        renderDashboard({ seg1: 'licenses' });
        expect(await within(menu()).findByRole('link', { name: 'Nextcloud instances' })).toHaveAttribute('href', expect.stringContaining('/admin/nextcloud-instances'));
    });

    it('gives an organisation admin one side and no page about the whole server', async () => {
        renderDashboard({ user: orgAdmin, license: enterprise, capabilities: COMPLIANCE });
        const nav = within(menu());
        // The pages that follow the organisation's availability come once it is read (closed until then).
        await nav.findByRole('link', { name: 'Microsoft 365' });
        expect(nav.queryByRole('radiogroup')).not.toBeInTheDocument();
        expect(nav.queryByText('Server')).not.toBeInTheDocument();
        // Changed on purpose (admin redesign): the folded pages; the Privacy Shield needs an admin of the home organisation.
        // Changed on purpose: no Agents page (Studio builds agents), although this admin holds admin_agents.
        expect(pageNames()).toEqual([
            'Organisation', 'People', 'Projects', 'Usage & monitoring',
            'Chat & models', 'Cowork',
            'Access', 'Security', 'Compliance',
            'Integrations', 'MCP', 'Nextcloud', 'Microsoft 365',
        ]);
        expect(nav.queryByTestId('server-wide-mark')).not.toBeInTheDocument();
    });

    // Changed on purpose: the agents tab is System agents, the platform admin's alone; the agent permissions open nothing else.
    it('refuses System agents to an organisation admin who holds every agent permission, with the menu still there', () => {
        const agentPerms = { ...orgAdmin, permissions: [...orgAdmin.permissions, 'admin_agents_chat', 'admin_agents_system'] };
        renderDashboard({ user: agentPerms, seg1: 'agents', seg2: 'system', license: enterprise });
        expect(screen.getByTestId('admin-access-denied-section')).toBeInTheDocument();
        expect(screen.queryByTestId('admin-tab-agents')).not.toBeInTheDocument();
        expect(pageNames()).not.toContain('System agents');
    });

    it('lists the Organisation pages for an organisation admin by role alone, and opens the overview on the bare address', async () => {
        const byRole = { id: 'u5', isAdmin: false, role: 'user', orgRole: 'admin', organizationId: 'org-1', permissions: [] };
        renderDashboard({ user: byRole, license: enterprise });
        await within(menu()).findByRole('link', { name: 'Microsoft 365' });
        // No 'org_admin' permission: the organisation-admin role opens it (and Access and People, which take org_admin too).
        expect(pageNames()).toEqual([
            'Organisation', 'People', 'Projects', 'Usage & monitoring',
            'Chat & models', 'Cowork',
            'Access', 'Security',
            'Integrations', 'MCP', 'Nextcloud', 'Microsoft 365',
        ]);
        expect(screen.getByTestId('admin-overview')).toBeInTheDocument();
        expect(within(menu()).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    });

    // Changed on purpose (wave 2): the refused tab is said so on its own address; it used to swap in Agents.
    it('refuses a server-wide page an organisation admin follows a link to, with the menu still there', () => {
        renderDashboard({ user: orgAdmin, seg1: 'ai-config', license: enterprise });
        expect(screen.getByTestId('admin-access-denied-section')).toBeInTheDocument();
        expect(screen.queryByTestId('admin-tab-ai-config')).not.toBeInTheDocument();
        expect(screen.queryByTestId('admin-tab-people')).not.toBeInTheDocument();
        expect(within(menu()).getByRole('link', { name: 'People' })).not.toHaveAttribute('aria-current');
    });

    it('waits for the licence before refusing a tier-gated tab: a fresh load of a deep link does not flash "access denied"', () => {
        // While the licence status loads the tier reads as Community, so System agents (Enterprise) is not open yet.
        renderDashboard({ seg1: 'agents', seg2: 'system', license: { loading: true } });
        expect(screen.getByTestId('admin-gates-pending')).toBeInTheDocument();
        expect(screen.queryByTestId('admin-access-denied-section')).not.toBeInTheDocument();
    });

    // Changed on purpose: System agents (the platform admin's) is the tier-gated page here; the organisation's Agents page is gone.
    it('keeps the System agents page when a re-read of the licence fails (a 429 on a fast reload)', async () => {
        const user = userEvent.setup();
        // Sign-in names the person (AuthedApp), whose memory this is.
        setCurrentUser(superAdmin.id);
        renderDashboard({ seg1: 'agents', seg2: 'system', license: enterprise });
        expect(within(menu()).getByRole('link', { name: 'System agents' })).toBeInTheDocument();
        cleanup();
        // A full reload in the same tab: the read answers 429, so the context's tier is its Community default.
        renderDashboard({ seg1: 'agents', seg2: 'system', license: { error: 'HTTP 429' } });
        expect(within(menu()).getByRole('link', { name: 'System agents' })).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('admin-tab-agents')).toBeInTheDocument();
        await user.click(within(menu()).getByRole('radio', { name: 'Organisation' }));
        expect(pageNames()).not.toContain('Agents');
    });
});
