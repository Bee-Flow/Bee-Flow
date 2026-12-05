// The admin dashboard's scope: the chip or picker in every page header, the
// organisation picker (URL ?org=, remembered per browser), the orgId it puts on
// the lists, and the menu's two sides.
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AdminDashboard from './AdminDashboard';
import LicenseContext from '@/components/licensing/LicenseContext';
import { withQueryClient } from '@/test/queryWrapper';
import { withShell } from '@/test/shellProviders';
import { withAdminMenuSlot } from '@/test/adminMenuSlotKit';

type LicenseValue = React.ComponentProps<typeof LicenseContext.Provider>['value'];

const ORGS = [{ id: 'org-a', name: 'Org A' }, { id: 'org-b', name: 'Org B' }];
const platformAdmin = { id: 'u1', isAdmin: true, role: 'admin', permissions: ['all'], homeOrganization: null };
const orgAdmin = {
    id: 'u4', isAdmin: false, role: 'user', orgRole: 'org_admin', organizationId: 'org-a', isHomeOrgAdmin: true,
    homeOrganization: { id: 'org-a', name: 'Org A' },
    permissions: ['org_admin', 'admin_security', 'manage_users'],
};

let asked: string[];

beforeEach(() => {
    asked = [];
    window.localStorage.clear();
    window.history.replaceState(null, '', '/app/admin/security');
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
        const address = String(url);
        asked.push(address);
        const body = address.includes('/auth/organizations') ? ORGS
            : /\/auth\/(users|groups|roles|permissions)/.test(address) ? [] : {};
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
});

function renderDashboard({ user = platformAdmin as object, seg1 = 'security', seg2 = 'users', seg3 = '', license = {} as Partial<LicenseValue> } = {}) {
    const value = { tier: 'community', deploymentMode: 'self-hosted', serverOverride: false, hasTier: () => false, hasFeature: () => false, ...license } as LicenseValue;
    const onNavigate = vi.fn();
    render(withQueryClient(
        <LicenseContext.Provider value={value}>
            {withShell(withAdminMenuSlot(<AdminDashboard user={user as never} onBack={vi.fn()} onNavigate={onNavigate} adminPath={{ seg1, seg2, seg3 }} />), { user, onNavigate })}
        </LicenseContext.Provider>,
    ));
    return { onNavigate };
}

const scope = () => screen.getByTestId('admin-scope');
const picker = () => screen.getByRole('combobox', { name: 'Organisation' });
const menu = () => within(within(screen.getByTestId('admin-rail')).getByRole('navigation', { name: 'Admin Dashboard' }));
const userListReads = () => asked.filter(u => u.includes('/auth/users'));
const orgParam = () => new URLSearchParams(window.location.search).get('org');

describe('platform admin: the organisation picker', () => {
    // Changed on purpose (admin redesign): the picker is the header's scope; the menu has no line of its own about it.
    it('starts on all organisations: the picker and the lists say so, no orgId is sent', async () => {
        renderDashboard();
        // The first render of the file loads the panels' modules too: more than the default second.
        await waitFor(() => expect(picker().querySelectorAll('option')).toHaveLength(3), { timeout: 5000 });
        expect(picker()).toHaveValue('');
        expect(picker()).toHaveAttribute('data-testid', 'admin-org-picker');
        expect(scope()).toHaveAttribute('data-kind', 'picker');
        expect(scope()).toHaveAttribute('data-reach', 'all-orgs');
        expect(scope()).toHaveTextContent('Showing every organisation on this server');
        expect(within(screen.getByTestId('admin-page-header')).getByTestId('admin-scope')).toBeInTheDocument();
        await waitFor(() => expect(userListReads().length).toBeGreaterThan(0));
        expect(userListReads().every(u => !u.includes('orgId='))).toBe(true);
    });

    it('a choice updates the URL, the sentence and the orgId on the next list read, and is remembered', async () => {
        const user = userEvent.setup();
        renderDashboard();
        await waitFor(() => expect(picker().querySelectorAll('option')).toHaveLength(3));
        await user.selectOptions(picker(), 'Org B');
        expect(orgParam()).toBe('org-b');
        expect(scope()).toHaveTextContent('Showing Org B only');
        expect(scope()).toHaveAttribute('data-reach', 'one-org');
        await waitFor(() => expect(userListReads().at(-1)).toContain('/auth/users?scope=admin&orgId=org-b'));
        expect(asked.some(u => u.includes('/auth/groups?scope=admin&orgId=org-b'))).toBe(true);
        expect(window.localStorage.getItem('beeflow.admin.org')).toBe('org-b');

        await user.selectOptions(picker(), 'All organisations');
        expect(orgParam()).toBeNull();
        expect(window.localStorage.getItem('beeflow.admin.org')).toBeNull();
    });

    it('a reload with ?org= opens on that organisation', async () => {
        window.history.replaceState(null, '', '/app/admin/security?org=org-b');
        renderDashboard();
        await waitFor(() => expect(picker()).toHaveValue('org-b'));
        expect(scope()).toHaveTextContent('Showing Org B only');
        expect(userListReads().every(u => u.includes('orgId=org-b'))).toBe(true);
    });

    it('without ?org= the last choice of this browser comes back, and goes into the URL', async () => {
        window.localStorage.setItem('beeflow.admin.org', 'org-a');
        renderDashboard();
        await waitFor(() => expect(picker()).toHaveValue('org-a'));
        expect(orgParam()).toBe('org-a');
    });

    it('an unknown ?org= falls back to all organisations', async () => {
        window.history.replaceState(null, '', '/app/admin/security?org=gone');
        renderDashboard();
        await waitFor(() => expect(picker().querySelectorAll('option')).toHaveLength(3));
        await waitFor(() => expect(orgParam()).toBeNull());
        expect(picker()).toHaveValue('');
        expect(scope()).toHaveTextContent('Showing every organisation on this server');
        await waitFor(() => expect(userListReads().at(-1)).not.toContain('orgId='));
    });

    it('a stale id waits for the organisation list and never reaches a request', async () => {
        let release: () => void = () => {};
        const listed = new Promise<void>(resolve => { release = resolve; });
        vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
            const address = String(url);
            asked.push(address);
            if (address.includes('/auth/organizations?scope=admin')) await listed;
            const body = address.includes('/auth/organizations') ? ORGS : /\/auth\/(users|groups|roles|permissions)/.test(address) ? [] : {};
            return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        }));
        window.history.replaceState(null, '', '/app/admin/security?org=gone');
        renderDashboard();
        expect(await screen.findByTestId('admin-org-pending')).toBeInTheDocument();
        expect(orgParam()).toBe('gone'); // kept until the list decides
        expect(userListReads()).toEqual([]);
        release();
        await waitFor(() => expect(userListReads().length).toBeGreaterThan(0));
        expect(screen.queryByTestId('admin-org-pending')).not.toBeInTheDocument();
        expect(asked.some(u => u.includes('orgId=gone'))).toBe(false);
        expect(orgParam()).toBeNull();
    });
});

describe('organisation admin', () => {
    it('never gets a picker, reads the organisation by name, and never sends an orgId, whatever the URL says', async () => {
        window.history.replaceState(null, '', '/app/admin/security?org=org-b');
        renderDashboard({ user: orgAdmin });
        await waitFor(() => expect(userListReads().length).toBeGreaterThan(0));
        expect(screen.queryByRole('combobox', { name: 'Organisation' })).not.toBeInTheDocument();
        expect(scope()).toHaveTextContent('Organisation: Org A');
        expect(scope()).toHaveAttribute('data-kind', 'org');
        // Changed on purpose (admin redesign): the organisation's name as a quiet line, and no side switch.
        expect(menu().getByTestId('admin-menu-org-name')).toHaveTextContent('Org A');
        expect(menu().queryByRole('radiogroup')).not.toBeInTheDocument();
        expect(asked.some(u => u.includes('orgId='))).toBe(false);
        expect(orgParam()).toBe('org-b'); // left alone: the URL is not this viewer's state
    });
});

describe('the scope follows the open section', () => {
    it('a server-wide tab of the Users screen switches the scope to the whole server', async () => {
        renderDashboard({ seg3: 'roles' });
        await waitFor(() => expect(scope()).toHaveAttribute('data-kind', 'server'));
        expect(scope()).toHaveAttribute('title', 'Changes here apply to every organisation on this server');
    });

    it('a whole-server page gets the whole-server chip', () => {
        renderDashboard({ seg1: 'modules', seg2: '' });
        expect(scope()).toHaveAttribute('data-kind', 'server');
        expect(scope()).toHaveTextContent('Whole server');
    });
});

describe('the menu', () => {
    // Changed on purpose (admin redesign): a switch between the two sides, each with its group headings.
    it('shows a platform admin the side of the page on screen, and the other side on the switch', async () => {
        const user = userEvent.setup();
        renderDashboard({ seg1: 'modules', seg2: '', license: { tier: 'enterprise', deploymentMode: 'cloud' } });
        expect(menu().getByRole('radio', { name: 'Server' })).toHaveAttribute('aria-checked', 'true');
        for (const eyebrow of ['AI & agents', 'Identity & access', 'Connections', 'Operations', 'Platform', 'Website']) expect(menu().getByText(eyebrow)).toBeInTheDocument();
        expect(menu().getAllByRole('link').map(a => a.textContent)).toEqual(expect.arrayContaining(['AI configuration', 'Modules', 'Support inbox', 'Release Notes']));
        await user.click(menu().getByRole('radio', { name: 'Organisation' }));
        expect(menu().getByText('Security & access')).toBeInTheDocument();
        expect(menu().queryByRole('link', { name: 'Modules' })).not.toBeInTheDocument();
    });

    // Changed on purpose (shell integration): the menu lives in the sidebar's panel; the dashboard has no drawer of its own.
    it('heads the menu in the sidebar with the switch', () => {
        renderDashboard({ seg1: 'modules', seg2: '' });
        const nav = screen.getByTestId('admin-menu');
        expect(within(screen.getByTestId('admin-rail')).getByTestId('admin-menu')).toBe(nav);
        expect(nav.firstElementChild).toHaveAttribute('role', 'radiogroup');
        expect(menu().getByRole('radiogroup', { name: 'Admin pages for' })).toBeInTheDocument();
        expect(menu().getByRole('radio', { name: 'Server' })).toHaveAttribute('aria-checked', 'true');
        expect(menu().getByRole('radio', { name: 'Organisation' })).toBeInTheDocument();
    });

    it('keeps the Organisation pages in the sidebar\'s menu, each going to its own address', async () => {
        const user = userEvent.setup();
        const { onNavigate } = renderDashboard({ seg1: 'organisation', seg2: 'encryption' });
        expect(menu().getByRole('link', { name: 'Security' })).toHaveAttribute('aria-current', 'page');
        await user.click(menu().getByRole('link', { name: 'MCP' }));
        expect(onNavigate).toHaveBeenCalledWith('admin/organisation/mcp');
    });
});
