import { render as rtlRender, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// The Studio screen lost its tab bar: its sections open from a flyout panel
// beside the sidebar's Studio entry (the switch in the header; from the same
// studioApps.jsx registry, gates included), and published App Studio apps are
// found under More. This file covers that sidebar side; Studio.registry.test.jsx
// covers the shell side.

// Controllable licence gate, fetch and storage, shared with the hoisted
// vi.mock factories. `fetchMock` answers the two menu-visibility endpoints the
// sidebar polls (approval facets, published forms); `storeMock` is a real
// store, because the rows seed themselves from the last remembered answer.
// `entitlementsMock` is the unified effective set (the Skills gate reads it)
// and `lockReason` decides hide-vs-lock for a failed gate; `runtimeMock.apps`
// stands in for the installed-module registry.
const { licenseMock, entitlementsMock, runtimeMock, fetchMock, storeMock, registryMock } = vi.hoisted(() => {
    // One vi.fn delegating to a swappable `impl`: serve() and the remembered-
    // answer tests set `impl`; the counts tests use the vi.fn API directly
    // (mockImplementation / mock.calls). Both styles work on the same mock.
    const fetchMock = vi.fn((url) => fetchMock.impl(url));
    fetchMock.impl = async () => ({ ok: false });
    return {
        licenseMock: { hasFeature: () => true },
        entitlementsMock: { can: () => true, lockReason: () => null, loading: false, error: null },
        runtimeMock: { apps: [] },
        fetchMock,
        storeMock: { data: {} },
        registryMock: { apps: null },
    };
});

/** Answer the sidebar's polls with `facets` and `forms`, miss on the rest. */
const serve = ({ facets = null, orgFacets = null, forms = null } = {}) => {
    fetchMock.impl = async (url) => {
        const u = String(url);
        if (u.includes('/approvals/facets')) {
            const f = u.includes('scope=org') ? orgFacets : facets;
            return f ? { ok: true, json: async () => ({ facets: f }) } : { ok: false };
        }
        if (u.includes('/automation/forms')) {
            return forms ? { ok: true, json: async () => ({ forms }) } : { ok: false };
        }
        return { ok: false };
    };
};

vi.mock('../../hooks/useTranslation', () => import('@/test/useTranslationMock'));
vi.mock('../appearance/ThemeContext', () => ({ useTheme: () => ({}) }));
vi.mock('../licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: (f) => licenseMock.hasFeature(f), deploymentMode: 'cloud' }),
}));
vi.mock('../licensing/EntitlementsContext', () => ({
    useEntitlements: () => ({
        can: (id) => entitlementsMock.can(id),
        lockReason: (id) => entitlementsMock.lockReason(id),
        loading: entitlementsMock.loading,
        error: entitlementsMock.error,
    }),
}));
vi.mock('../../utils/helpers', () => ({
    API_BASE: '',
    authFetch: fetchMock,
}));
vi.mock('../../utils/scopedStorage', () => ({
    default: {
        getItem: (k) => storeMock.data[k] ?? null,
        setItem: (k, v) => { storeMock.data[k] = v; },
    },
    // Nobody signed in as far as per-person memory goes (the admin licence tier memory reads it).
    getCurrentUser: () => null,
}));
// The registry stays real unless a test hands it a section list of its own —
// only the "no sections at all" case needs to replace it.
vi.mock('../admin/Studio/studioApps', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        get STUDIO_APPS() { return registryMock.apps ?? actual.STUDIO_APPS; },
    };
});
vi.mock('./NotificationCenter', () => ({ default: () => null }));
vi.mock('./NavLink', () => ({
    default: ({ children, onNavigate, onClick, ...p }) => (
        <a {...p} onClick={(e) => { e.preventDefault(); onClick?.(e); onNavigate?.(); }}>{children}</a>
    ),
}));
vi.mock('../icons/AppIcon', () => ({ default: ({ name }) => <span data-appicon={name} /> }));
vi.mock('../../moduleRuntime/registry', () => ({ useRuntimeStudioApps: () => runtimeMock.apps }));
vi.mock('../admin/Studio/AppStudio/studioAppsApi', () => ({
    studioAppsApi: { listAccessible: vi.fn(), listMine: vi.fn() },
}));

import Sidebar from './Sidebar';
import { queryWrapper } from '../../test/queryWrapper';
import { studioAppsApi } from '../admin/Studio/AppStudio/studioAppsApi';

// The hooks under this tree read through React Query, so every render needs
// a client above it — a fresh one per render, never the app singleton.
const render = (ui, options) => rtlRender(ui, { wrapper: queryWrapper(), ...options });

const renderSidebar = (props = {}) => render(
    <Sidebar
        isOpen
        toggleSidebar={() => {}}
        user={{ isAdmin: true, permissions: ['all'] }}
        hasPermission={() => true}
        onNavigate={vi.fn()}
        currentPage="agents"
        onDirectChat={() => {}}
        onOpenMarketplace={() => {}}
        onOpenSearch={() => {}}
        onLogout={() => {}}
        {...props}
    />
);

/* Back to a fresh, empty workspace: no remembered rows, nothing published,
   nothing to approve. Each describe opts in to what it needs on top. */
const resetSidebarMocks = () => {
    cleanup();
    // Every licence but webpages: someone who may make webpages gets the
    // Toolbox row for that alone (sidebarNav.toolbox.test.ts), which would
    // blur the apps and forms cases below.
    licenseMock.hasFeature = (f) => f !== 'webpages';
    entitlementsMock.can = () => true;
    entitlementsMock.lockReason = () => null;
    entitlementsMock.loading = false;
    entitlementsMock.error = null;
    runtimeMock.apps = [];
    storeMock.data = {};
    registryMock.apps = null;
    fetchMock.mockReset();
    fetchMock.impl = async () => ({ ok: false });
    fetchMock.mockImplementation((url) => fetchMock.impl(url));
    serve();
    studioAppsApi.listAccessible.mockResolvedValue({ apps: [] });
    // /mine may 403 for pure consumers — the flyout must survive that.
    studioAppsApi.listMine.mockResolvedValue({ apps: [] });
};

// Studio is a line in the profile menu; the account area carries its tour anchor only for someone who has it.
const studioLine = () => document.querySelector('[data-tour="nav-studio"]');
// The sections someone gets, as the Studio rail lists them (Start is not a section).
const railSections = () => [...document.querySelectorAll('[data-testid^="rail-"]')]
    .map((el) => el.getAttribute('data-testid').slice('rail-'.length))
    .filter((id) => /^[A-Za-z]+$/.test(id) && !['start', 'approvals', 'tooltip'].includes(id));

const openMore = () => userEvent.click(screen.getByTestId('nav-more'));

describe('Sidebar — member documents', () => {
    beforeEach(resetSidebarMocks);

    it('opens documents without Studio rights', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate, user: { id: 'member', permissions: ['page_chat'] }, hasPermission: () => false, currentPage: 'documents', directChatMode: true });
        expect(studioLine()).toBeNull();
        expect(screen.getByTestId('nav-documents')).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('sidebar-new-chat')).not.toHaveAttribute('aria-current');
        await user.click(screen.getByTestId('nav-documents'));
        expect(onNavigate).toHaveBeenCalledWith('documents');
    });

    it('offers Documents in the phone menu too: the library works on a phone', () => {
        renderSidebar({ isMobile: true });
        expect(screen.getByTestId('nav-documents')).toBeTruthy();
    });
});

// A Community org: no licence features, nothing effective, and every gated
// capability either outside the plan ('ceiling') or, for Skills, inside the
// plan but not switched on ('not_granted').
const asCommunityOrg = () => {
    licenseMock.hasFeature = () => false;
    entitlementsMock.can = () => false;
    entitlementsMock.lockReason = (id) => (id === 'skills' ? 'not_granted' : 'ceiling');
};

const holds = (perms) => (p) => perms.includes(p);

describe('Sidebar — Studio in the profile menu', () => {
    beforeEach(resetSidebarMocks);

    it('is the Studio side of the switch at the top, with Chats on; not a row, not a line in the profile menu', async () => {
        const user = userEvent.setup();
        renderSidebar();
        expect(screen.queryByTestId('nav-studio')).toBeNull();
        expect(screen.getByTestId('workspace-switch-chats')).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('workspace-switch-studio')).not.toHaveAttribute('aria-current');
        await user.click(screen.getByTestId('sidebar-profile'));
        expect(screen.queryByTestId('profile-menu-studio')).toBeNull();
    });

    it('opens Studio on its Start page for a builder', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        await user.click(screen.getByTestId('workspace-switch-studio'));
        expect(onNavigate).toHaveBeenCalledWith('studio/start');
    });

    it('carries the tour anchor on the Studio side of the switch', () => {
        const { container } = renderSidebar();
        expect(container.querySelector('[data-tour="nav-studio"]')).toBe(screen.getByTestId('workspace-switch-studio'));
    });

    it('does not poll the Studio counts outside Studio: only the rail shows them', () => {
        renderSidebar();
        expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/studio/counts'))).toBe(false);
    });

    it('on the Studio rail the switch has Studio on, and Chat goes back to the chats', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate, currentPage: 'studio', studioRoute: { section: 'agents', id: null } });
        expect(screen.getByTestId('workspace-switch-studio')).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('workspace-switch-studio')).toHaveTextContent('Studio');
        await user.click(screen.getByTestId('workspace-switch-chats'));
        expect(onNavigate).toHaveBeenCalledWith('agents');
    });

    it('steps aside for the Studio rail on a Studio page, handing over the rows it resolved (H1)', () => {
        // The flyout's active-section marking was only ever reachable on
        // /app/studio — `active` is `currentPage === 'studio' && …` — and that
        // is exactly where the rail now stands instead. So the assertion moves
        // with the chrome: the rail marks the active row, and what belongs
        // here is that the sidebar hands over at all, with the same gated
        // sections it had resolved.
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'skills', id: null } });
        expect(screen.getByTestId('studio-rail')).toBeTruthy();
        expect(screen.queryByTestId('sidebar')).toBeNull();
        expect(screen.getByTestId('rail-skills').getAttribute('aria-current')).toBe('page');
        expect(screen.getByTestId('rail-agents').getAttribute('aria-current')).toBeNull();
    });

    it('shows the Chat menu, not the Studio rail, on the Approvals slice', () => {
        // Approvals is a place under More: opening it leaves Studio's rail
        // behind and keeps the Chat side of the switch.
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'approvals', id: null } });
        expect(screen.queryByTestId('studio-rail')).toBeNull();
        expect(screen.getByTestId('sidebar')).toBeTruthy();
        expect(screen.getByTestId('workspace-switch-chats')).toHaveAttribute('aria-current', 'page');
    });

    it('keeps the ordinary sidebar for someone who never had a Studio row', () => {
        // No admin rights, no permission that opens a section → canSeeStudio
        // is false. The shell refuses the section itself
        // (Studio.registry.test.jsx); the chrome stays the one they know.
        renderSidebar({
            currentPage: 'studio',
            studioRoute: { section: 'agents', id: null },
            user: { isAdmin: false, permissions: [] },
            hasPermission: () => false,
        });
        expect(screen.queryByTestId('studio-rail')).toBeNull();
        expect(screen.getByTestId('sidebar')).toBeTruthy();
    });
});

// "Only the parts they have rights to": Studio is no longer a builders-only
// room. Anyone for whom a section passes its own gate gets the Studio row,
// holding exactly those sections; nobody gets a row for Documents alone,
// which every member already opens from its own sidebar row.
describe('Sidebar — Studio for a member, by the sections their role opens', () => {
    beforeEach(resetSidebarMocks);

    // The server-resolved programme map (licence × beta) every login carries;
    // all on, so the role is the only thing that varies.
    const ALL_ON = { automations: true, webpages: true, app_studio: true, meeting_notes: true };
    const member = (perms) => ({
        user: { id: 'm', orgRole: 'member', permissions: perms, canUseFeature: ALL_ON },
        hasPermission: holds(perms),
    });
    it('use_meeting_notes (Meeting Notes on for them): Meetings as a place under More, and no Studio', async () => {
        renderSidebar({ ...member(['page_chat', 'use_meeting_notes']), currentPage: 'meetings' });
        expect(studioLine()).toBeNull();
        expect(screen.getByTestId('nav-more')).toHaveAttribute('aria-current', 'page');
        await openMore();
        expect(screen.getByTestId('more-meetings')).toHaveAttribute('aria-current', 'page');
        expect(screen.queryByTestId('workspace-switch')).toBeNull();
    });

    it('Meeting Notes on for them but the PERMISSION missing: no Studio row', () => {
        // The licence and the programme pass; the role says no.
        renderSidebar(member(['page_chat', 'use_notebooks']));
        expect(studioLine()).toBeNull();
    });

    it('use_notebooks only: no Studio row — notebooks are a document type, opened from Documents', () => {
        renderSidebar(member(['use_notebooks']));
        expect(studioLine()).toBeNull();
        expect(screen.getByTestId('nav-documents')).toBeTruthy();
    });

    it('nothing at all: no Studio row, and no counts poll', () => {
        renderSidebar(member([]));
        expect(studioLine()).toBeNull();
        expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/studio/counts'))).toBe(false);
    });

    it('the default Member role (datatables, approvals, apps, forms, notebooks) gets no Studio: Datatables is for automation builders', () => {
        // server/config/orgRoles.json `member`: use_datatables alone opens
        // nothing — a table is rows automations keep, and they build none.
        renderSidebar(member(['use_notebooks', 'use_datatables', 'use_approvals', 'use_apps', 'use_forms']));
        expect(studioLine()).toBeNull();
    });

    it('an automation author with Datatables sees no form editor without the Forms grant', () => {
        renderSidebar({ ...member(['use_datatables', 'use_automations']), currentPage: 'studio', studioRoute: { section: 'datatables', id: null } });
        expect(railSections().sort()).toEqual(['aiTasks', 'datatables', 'documents', 'runs']);
    });

    it('the Forms grant adds the form editor to the same author’s Studio', () => {
        renderSidebar({ ...member(['use_datatables', 'use_automations', 'use_forms']), currentPage: 'studio', studioRoute: { section: 'datatables', id: null } });
        expect(railSections().sort()).toEqual(['aiTasks', 'datatables', 'documents', 'forms', 'runs']);
    });

    it('a section that is only LOCKED for them earns no Studio row', () => {
        // Community org: the role opens Meeting Notes, the plan does not. A
        // signpost is not a door, so there is nothing of theirs to open.
        asCommunityOrg();
        renderSidebar(member(['use_meeting_notes']));
        expect(studioLine()).toBeNull();
    });

    it('on a Studio page they get the rail with their sections — and no Start, which is a builder\'s dashboard', () => {
        renderSidebar({
            ...member(['manage_apps']),
            currentPage: 'studio',
            studioRoute: { section: 'apps', id: null },
        });
        expect(screen.getByTestId('studio-rail')).toBeTruthy();
        expect(screen.queryByTestId('rail-start')).toBeNull();
        expect(screen.getByTestId('rail-apps').getAttribute('aria-current')).toBe('page');
        expect(screen.queryByTestId('rail-agents')).toBeNull();
    });

    it('a builder keeps the Start row on the rail', () => {
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'agents', id: null } });
        expect(screen.getByTestId('rail-start')).toBeTruthy();
    });

    it('an admin sees every section exactly as before', () => {
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'agents', id: null } });
        expect(railSections().sort()).toEqual([
            'agents', 'aiTasks', 'apps', 'datatables', 'documents', 'forms', 'knowledge',
            'playbooks', 'runs', 'skills', 'solutions',
        ]);
    });
});

// Approvals is not a sidebar row and not part of Studio: it is a place under More (what waits is also in the Cowork
// count, in Cowork's "Waiting for you" and in the bell). Its page keeps the Chat menu around it.
describe('Sidebar — Approvals: a place under More, never on the Studio rail', () => {
    beforeEach(resetSidebarMocks);

    const onApprovals = { currentPage: 'studio', studioRoute: { section: 'approvals', id: null } };
    const litRows = () => [...screen.getByTestId('sidebar').querySelectorAll('[aria-current="page"]:not([data-testid^="workspace-switch-"])')]
        .map((el) => el.getAttribute('data-testid'));

    it('is never a row of the sidebar, waiting or not', async () => {
        serve({ facets: { status: { pending: 3, approved: 1 } } });
        renderSidebar();
        await waitFor(() => expect(storeMock.data['sidebar_has_approvals']).toBe('1'));
        expect(screen.queryByTestId('nav-approvals')).toBeNull();
    });

    it('is listed under More on any approval, pending or not, and navigates to its page', async () => {
        const user = userEvent.setup();
        // It must not depend on something being PENDING: the decided ones are
        // a record people go looking for.
        serve({ facets: { status: { approved: 2, rejected: 1 } } });
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        await openMore();
        await user.click(await screen.findByTestId('more-approvals'));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/approvals');
    });

    it('has no row on the Studio rail, even where the answer is remembered', () => {
        storeMock.data['sidebar_has_approvals'] = '1';
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'agents', id: null } });
        expect(screen.getByTestId('studio-rail')).toBeTruthy();
        expect(screen.queryByTestId('rail-approvals')).toBeNull();
    });

    it('opened from More, keeps the Chat menu: no Studio rail, the Chat side current, More lit', () => {
        storeMock.data['sidebar_has_approvals'] = '1';
        renderSidebar(onApprovals);
        expect(screen.queryByTestId('studio-rail')).toBeNull();
        expect(screen.getByTestId('workspace-switch-chats')).toHaveAttribute('aria-current', 'page');
        expect(screen.getByTestId('workspace-switch-studio')).not.toHaveAttribute('aria-current');
        expect(litRows()).toEqual(['nav-more']);
    });

    it('lights its own row instead of More when the person keeps it in the menu', () => {
        storeMock.data['sidebar_has_approvals'] = '1';
        storeMock.data['sidebar_more_pins'] = JSON.stringify(['approvals']);
        renderSidebar(onApprovals);
        expect(screen.queryByTestId('studio-rail')).toBeNull();
        expect(litRows()).toEqual(['nav-approvals']);
    });

    it('stays away for someone who has never been in an approval', async () => {
        serve({ facets: { status: {} } });
        renderSidebar();
        // Let the poll resolve: the entry must not appear afterwards either.
        await waitFor(() => expect(storeMock.data['sidebar_has_approvals']).toBe('0'));
        await openMore();
        expect(screen.queryByTestId('more-approvals')).toBeNull();
    });

    it('asks org-wide before taking the entry away from an org admin', async () => {
        // An admin's own inbox being empty is not an empty section: they browse
        // the whole organisation's record, and that is the entry's whole point
        // for them.
        serve({ facets: { status: {} }, orgFacets: { status: { approved: 4 } } });
        renderSidebar({ user: { orgRole: 'org_admin', organizationId: 'org-1', permissions: [] } });
        await openMore();
        expect(await screen.findByTestId('more-approvals')).toBeTruthy();
    });

    it('does not ask org-wide for an admin without an organisation (the org scope would answer 403)', async () => {
        serve({ facets: { status: {} }, orgFacets: { status: { approved: 4 } } });
        const seen = [];
        const base = fetchMock.impl;
        fetchMock.impl = (url) => { seen.push(String(url)); return base(url); };
        renderSidebar({ user: { isAdmin: true, permissions: ['all'] } });
        await waitFor(() => expect(seen.some(u => u.includes('scope=mine'))).toBe(true));
        expect(seen.some(u => u.includes('scope=org'))).toBe(false);
    });

    it('does not ask org-wide for an ordinary member', async () => {
        serve({ facets: { status: {} }, orgFacets: { status: { approved: 4 } } });
        const seen = [];
        const base = fetchMock.impl;
        fetchMock.impl = (url) => { seen.push(String(url)); return base(url); };
        renderSidebar({
            user: { orgRole: 'member', permissions: ['use_approvals'] },
            hasPermission: (p) => p === 'use_approvals',
        });
        await waitFor(() => expect(seen.some(u => u.includes('scope=mine'))).toBe(true));
        expect(seen.some(u => u.includes('scope=org'))).toBe(false);
    });

    it('is under More straight away from the remembered answer, before the poll lands', async () => {
        // No reshuffle on every load: the entry is drawn in the shape it had
        // last time and only corrected if the answer actually changed.
        storeMock.data['sidebar_has_approvals'] = '1';
        renderSidebar();
        await openMore();
        expect(screen.getByTestId('more-approvals')).toBeTruthy();
    });

    it('goes away when the org role does not grant use_approvals', async () => {
        // The licence says this installation sells approvals; the role says
        // whether this person is one of the people who handle them.
        storeMock.data['sidebar_has_approvals'] = '1';
        renderSidebar({ hasPermission: (p) => p !== 'use_approvals' });
        await openMore();
        expect(screen.queryByTestId('more-approvals')).toBeNull();
    });

    it('goes away without the approvals licence', async () => {
        licenseMock.hasFeature = (f) => f !== 'approvals';
        storeMock.data['sidebar_has_approvals'] = '1';
        renderSidebar();
        await openMore();
        expect(screen.queryByTestId('more-approvals')).toBeNull();
    });
});

describe('Sidebar — published apps under More', () => {
    beforeEach(() => {
        resetSidebarMocks();
        studioAppsApi.listAccessible.mockResolvedValue({
            apps: [
                { id: 'a1', name: 'Quote intake', description: 'Turn a PO into a quote', isPublished: true, icon: 'FileText', accentColor: '#0F766E' },
                { id: 'a3', name: 'Draft thing', isPublished: false },
                { id: 'a2', name: 'Order lookup', is_published: true },
            ],
        });
    });

    it('lists Applications under More, marked on a running app; the apps themselves are on the page', async () => {
        renderSidebar({ currentPage: 'appRun' });
        await waitFor(() => expect(storeMock.data['sidebar_has_apps']).toBe('1'));
        expect(screen.getByTestId('nav-more')).toHaveAttribute('aria-current', 'page');
        await openMore();
        expect(screen.getByTestId('more-apps')).toHaveAttribute('aria-current', 'page');
        expect(screen.queryByText('Quote intake')).toBeNull();
    });

    it('opens the directory from its line', async () => {
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate, currentPage: 'forms' });
        await openMore();
        await userEvent.click(await screen.findByTestId('more-apps'));
        expect(onNavigate).toHaveBeenLastCalledWith('apps');
    });

    it('goes away when the org role does not grant use_apps', async () => {
        renderSidebar({ hasPermission: (p) => p !== 'use_apps', currentPage: 'apps' });
        expect(studioAppsApi.listAccessible).not.toHaveBeenCalled();
        await openMore();
        expect(screen.queryByTestId('more-apps')).toBeNull();
    });

    it('is not listed at all when nothing is published for this person', async () => {
        // Drafts do not count — the line IS the published-apps directory, and a
        // builder still reaches App Studio through Studio → Apps.
        studioAppsApi.listAccessible.mockResolvedValue({ apps: [{ id: 'a3', name: 'Draft thing', isPublished: false }] });
        studioAppsApi.listMine.mockResolvedValue({ apps: [] });
        renderSidebar({ currentPage: 'apps' });
        await waitFor(() => expect(storeMock.data['sidebar_has_apps']).toBe('0'));
        await openMore();
        expect(screen.queryByTestId('more-apps')).toBeNull();
    });

    it('keeps the line through a failed load rather than emptying the menu', async () => {
        storeMock.data['sidebar_has_apps'] = '1';
        studioAppsApi.listAccessible.mockRejectedValue(new Error('offline'));
        studioAppsApi.listMine.mockRejectedValue(new Error('offline'));
        renderSidebar({ currentPage: 'apps' });
        await openMore();
        expect(screen.getByTestId('more-apps')).toBeTruthy();
        await waitFor(() => expect(studioAppsApi.listAccessible).toHaveBeenCalled());
        expect(storeMock.data['sidebar_has_apps']).toBe('1');
        expect(screen.getByTestId('more-apps')).toBeTruthy();
    });
});

// Forms is a line of More. Sidebar.forms.test.jsx covers which forms count.
describe('Sidebar — forms under More', () => {
    beforeEach(resetSidebarMocks);

    it('gives someone with only forms a Forms line, and no Applications', async () => {
        serve({ forms: [{ id: 'f1', title: 'Leave request', description: 'Ask for time off', live: true }] });
        renderSidebar({ currentPage: 'forms' });
        await waitFor(() => expect(storeMock.data['sidebar_has_forms']).toBe('1'));
        await openMore();
        expect(screen.getByTestId('more-forms')).toBeTruthy();
        expect(screen.queryByTestId('more-apps')).toBeNull();
    });

    it('lists Tasks, Meetings, Applications, Forms in that order, then Learning Center and Settings (Help is in the account menu)', async () => {
        serve({ forms: [{ id: 'f1', title: 'Leave request', live: true }] });
        studioAppsApi.listAccessible.mockResolvedValue({ apps: [{ id: 'a1', name: 'Quote intake', isPublished: true }] });
        renderSidebar();
        await waitFor(() => expect(storeMock.data['sidebar_has_forms']).toBe('1'));
        await waitFor(() => expect(storeMock.data['sidebar_has_apps']).toBe('1'));
        await openMore();
        const rows = [...screen.getByTestId('more-panel').querySelectorAll('a')].map((el) => el.getAttribute('data-testid'));
        expect(rows).toEqual(['more-tasks', 'more-meetings', 'more-apps', 'more-forms', 'more-learning', 'more-settings', 'more-all']);
    });

    it('is marked on the forms pages', async () => {
        storeMock.data['sidebar_has_forms'] = '1';
        renderSidebar({ currentPage: 'forms' });
        await openMore();
        expect(screen.getByTestId('more-forms')).toHaveAttribute('aria-current', 'page');
    });

    it('goes away when the org role does not grant use_forms', async () => {
        serve({ forms: [{ id: 'f1', title: 'Leave request', live: true }] });
        renderSidebar({ hasPermission: (p) => p !== 'use_forms', currentPage: 'forms' });
        await openMore();
        expect(screen.queryByTestId('more-forms')).toBeNull();
    });

    it('stays out of the menu when the organisation has published none', async () => {
        serve({ forms: [] });
        renderSidebar({ currentPage: 'forms' });
        await waitFor(() => expect(storeMock.data['sidebar_has_forms']).toBe('0'));
        await openMore();
        expect(screen.queryByTestId('more-forms')).toBeNull();
    });
});

describe('Sidebar — the Studio entry', () => {
    beforeEach(resetSidebarMocks);

    // Someone who builds lands on Start whatever sections passed; where a non-builder lands is studioLanding's (studioNav.test.js).
    it('opens Start for a builder even when one section is all that passed its gate', async () => {
        const user = userEvent.setup();
        licenseMock.hasFeature = () => false;
        const onNavigate = vi.fn();
        renderSidebar({
            onNavigate,
            user: { isAdmin: true, permissions: [] },
            hasPermission: (p) => p === 'manage_agents',
        });
        await user.click(screen.getByTestId('workspace-switch-studio'));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/start');
    });

    it('is not listed when the org role grants no Studio section', () => {
        // A Member: no builder permission, so every section's gate says no even
        // on a full licence, and a row opening an empty panel is worse than no
        // row. Their More is unaffected.
        renderSidebar({
            user: { orgRole: 'member', permissions: ['use_notebooks', 'use_datatables', 'use_approvals'] },
            hasPermission: (p) => ['use_notebooks', 'use_datatables', 'use_approvals'].includes(p),
        });
        expect(studioLine()).toBeNull();
    });

    it('is not listed when no section passes its gate', () => {
        // The permission says this person may build; the sections say there is
        // nothing here to build with. A row opening an empty panel is worse
        // than no row.
        registryMock.apps = [];
        renderSidebar();
        expect(studioLine()).toBeNull();
    });
});
