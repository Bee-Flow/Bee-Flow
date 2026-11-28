import { render as rtlRender, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// The Studio screen lost its tab bar: its sections open from a flyout panel
// beside the sidebar's Studio entry (in the footer, beside the account; from
// the same studioApps.jsx registry, gates included), and published App Studio
// apps open from the Apps row the same way. This file covers that sidebar side; Studio.registry.test.jsx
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
vi.mock('./NavLink', () => ({ default: ({ children, ...p }) => <a {...p}>{children}</a> }));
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

const openStudioFlyout = () => fireEvent.click(screen.getByTestId('nav-studio'));
// The Apps row itself waits for the published-apps load — it is not in the
// menu until there is something published for this person to open.
const openAppsFlyout = async () => fireEvent.click(await screen.findByTestId('nav-toolbox'));

describe('Sidebar — member documents', () => {
    beforeEach(resetSidebarMocks);

    it.each([true, false])('opens documents without Studio rights, with sidebar open=%s', async (isOpen) => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ isOpen, onNavigate, user: { id: 'member', permissions: ['page_chat'] }, hasPermission: () => false, currentPage: 'documents', directChatMode: true });
        expect(screen.queryByTestId('nav-studio')).toBeNull();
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

// Every Studio permission an org admin's role carries — the role half held
// constant, so a lock below is a LICENCE lock and nothing else.
const ADMIN_ROLE_PERMS = [
    'manage_agents', 'manage_skills', 'manage_knowledge', 'use_datatables', 'manage_datatables',
    'use_webpages', 'use_automations', 'use_approvals', 'use_apps', 'manage_apps',
    'use_forms', 'use_solutions', 'use_meeting_notes',
];
const holds = (perms) => (p) => perms.includes(p);

describe('Sidebar — Studio flyout (registry-driven)', () => {
    beforeEach(resetSidebarMocks);

    it('renders every gate-passing Studio section in the flyout, with its short description', () => {
        renderSidebar();
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
        openStudioFlyout();
        for (const id of ['agents', 'skills', 'knowledge', 'aiTasks', 'datatables', 'apps', 'playbooks', 'solutions']) {
            expect(screen.getByTestId(`nav-studio-${id}`)).toBeTruthy();
        }
        // Meetings and Documents have rows of their own, Webpages a tab in the Toolbox: not listed here.
        expect(screen.queryByTestId('nav-studio-meetingNotes')).toBeNull();
        expect(screen.queryByTestId('nav-studio-webpages')).toBeNull();
        expect(screen.queryByTestId('nav-studio-documents')).toBeNull();
        // Descriptions come from the registry's descKey/descFallback.
        expect(screen.getByText('Create and manage your agents')).toBeTruthy();
        expect(screen.getByText('Reusable abilities for your agents')).toBeTruthy();
    });

    it('groups the sections under Build · AI · Bundle, in registry order', () => {
        renderSidebar();
        openStudioFlyout();
        const build = screen.getByTestId('flyout-group-build');
        const ai = screen.getByTestId('flyout-group-ai');
        const bundle = screen.getByTestId('flyout-group-bundle');
        expect(build.textContent).toContain('Build');
        expect(ai.textContent).toContain('AI');
        expect(bundle.textContent).toContain('Bundle');
        // Each section sits under its own heading, not merely somewhere in the
        // panel — the whole point of the grouping.
        for (const id of ['aiTasks', 'datatables', 'apps']) {
            expect(build.querySelector(`[data-testid="nav-studio-${id}"]`)).toBeTruthy();
        }
        for (const id of ['agents', 'skills', 'knowledge']) {
            expect(ai.querySelector(`[data-testid="nav-studio-${id}"]`)).toBeTruthy();
        }
        expect(bundle.querySelector('[data-testid="nav-studio-playbooks"]')).toBeTruthy();
        expect(bundle.querySelector('[data-testid="nav-studio-solutions"]')).toBeTruthy();
        // Build, then AI, then Bundle — the rail's order.
        expect(build.compareDocumentPosition(ai) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(ai.compareDocumentPosition(bundle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // No installed modules → no Add-ons heading (empty groups are dropped).
        expect(screen.queryByTestId('flyout-group-modules')).toBeNull();
    });

    it('tints each section glyph with its kind colour', () => {
        renderSidebar();
        openStudioFlyout();
        const glyph = screen.getByTestId('nav-studio-knowledge').querySelector('svg');
        expect(glyph.style.color).toBe('var(--kind-kb)');
        expect(screen.getByTestId('nav-studio-aiTasks').querySelector('svg').style.color).toBe('var(--type-trigger)');
    });

    it('never lists Approvals or Support in the Studio panel', () => {
        // Approvals is `hiddenFromNav`: it has its own top-level row (below),
        // and the same destination twice one hover apart is not a second
        // entrance. Support is not a Studio section at all any more.
        renderSidebar();
        openStudioFlyout();
        expect(screen.queryByTestId('nav-studio-approvals')).toBeNull();
        expect(screen.queryByTestId('nav-studio-support')).toBeNull();
    });

    it('on a Community org: licence-gated rows are PRESENT but locked; permission-style gates still hide', () => {
        asCommunityOrg();
        // No canUseFeature map and no beta grants → canUse() is false too.
        // The role carries every Studio permission, which is what separates
        // "your licence does not include this" (locked) from "your role does
        // not include this" (hidden — the next test).
        renderSidebar({
            user: { isAdmin: true, permissions: [] },
            hasPermission: holds(ADMIN_ROLE_PERMS),
        });
        openStudioFlyout();
        // Always-on.
        for (const id of ['agents', 'knowledge']) {
            const row = screen.getByTestId(`nav-studio-${id}`);
            expect(row.disabled).toBe(false);
            expect(row.getAttribute('data-locked')).toBeNull();
        }
        // Locked with an upgrade hint — the org learns these exist. NOT the
        // `disabled` attribute (Firefox shows no title on one, and the
        // keyboard cannot reach it): aria-disabled, and the hint as a
        // visible line under the label as well as the tooltip.
        for (const id of ['apps', 'solutions', 'aiTasks', 'datatables']) {
            const row = screen.getByTestId(`nav-studio-${id}`);
            expect(row.disabled, `${id} disabled`).toBe(false);
            expect(row.getAttribute('aria-disabled')).toBe('true');
            expect(row.getAttribute('title')).toBe('Available on a higher plan');
            expect(screen.getByTestId(`nav-studio-${id}-lock`)).toBeTruthy();
            expect(screen.getByTestId(`nav-studio-${id}-lock-hint`).textContent).toBe('Available on a higher plan');
            expect(row.className).toMatch(/cursor-not-allowed/);
        }
        // Skills: in the plan but not switched on → "ask an admin".
        const skills = screen.getByTestId('nav-studio-skills');
        expect(skills.disabled).toBe(false);
        expect(skills.getAttribute('aria-disabled')).toBe('true');
        expect(skills.getAttribute('title')).toBe('Not switched on for your organisation — ask an admin');
        expect(screen.getByTestId('nav-studio-skills-lock-hint').textContent).toBe('Not switched on for your organisation — ask an admin');
        // The locked rows keep their headings alive — Build holds Apps,
        // Bundle holds Solutions.
        expect(screen.getByTestId('flyout-group-build')).toBeTruthy();
        expect(screen.getByTestId('flyout-group-bundle')).toBeTruthy();
    });

    it('on a Community org, a row whose PERMISSION the role lacks is hidden, not locked', () => {
        // An upgrade would not open it for this person either, so "Available
        // on a higher plan" would be a promise nobody can keep. Only the
        // permission differs from the test above.
        asCommunityOrg();
        renderSidebar({
            user: { isAdmin: true, permissions: [] },
            hasPermission: holds(['manage_agents', 'manage_skills', 'manage_knowledge']),
        });
        openStudioFlyout();
        for (const id of ['webpages', 'apps', 'meetingNotes', 'solutions', 'aiTasks', 'datatables', 'forms', 'runs', 'playbooks']) {
            expect(screen.queryByTestId(`nav-studio-${id}`), id).toBeNull();
        }
        // The permission it does hold still locks on the licence/beta.
        expect(screen.getByTestId('nav-studio-skills').getAttribute('aria-disabled')).toBe('true');
        expect(screen.getByTestId('nav-studio-agents').getAttribute('data-locked')).toBeNull();
    });

    it('a locked row neither navigates nor offers a sub-panel', async () => {
        const user = userEvent.setup();
        // (The Studio ROW's own landing — first UNLOCKED section — is
        // firstOpenStudioSection, pinned in studioApps.test.jsx; on desktop
        // the row click toggles the flyout, so it cannot be reached here.)
        asCommunityOrg();
        const onNavigate = vi.fn();
        // The role still grants the Community sections; what varies here is
        // the licence, so the locked row is a licence lock, not a role hide.
        renderSidebar({ onNavigate, user: { isAdmin: true, permissions: [] }, hasPermission: holds(ADMIN_ROLE_PERMS) });
        openStudioFlyout();
        await user.click(screen.getByTestId('nav-studio-apps'));
        expect(onNavigate).not.toHaveBeenCalled();
        expect(screen.getByTestId('nav-studio-apps').getAttribute('aria-haspopup')).toBeNull();
        // The flyout stays open — nothing happened.
        expect(screen.getByTestId('flyout-studio')).toBeTruthy();
        // The open ones still navigate.
        await user.click(screen.getByTestId('nav-studio-agents'));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/agents');
    });

    it('a failed gate whose entitlement IS effective is a permission matter and stays hidden', () => {
        // lockReason answers null (effective) while the licence flag says no:
        // a hide, exactly as before the lock variant existed.
        licenseMock.hasFeature = () => false;
        entitlementsMock.can = () => true;
        entitlementsMock.lockReason = () => null;
        renderSidebar({ user: { isAdmin: true, permissions: [] }, hasPermission: () => false });
        openStudioFlyout();
        for (const id of ['webpages', 'apps', 'meetingNotes', 'solutions', 'aiTasks', 'datatables']) {
            expect(screen.queryByTestId(`nav-studio-${id}`)).toBeNull();
        }
        // Documents is ungated on purpose but has a row of its own, so it is
        // not listed here either: a group that empties out disappears, Build
        // and Bundle alike.
        expect(screen.queryByTestId('nav-studio-documents')).toBeNull();
        expect(screen.queryByTestId('flyout-group-bundle')).toBeNull();
    });

    it('while the entitlements are still loading, no row is locked — a licensed org must not see "higher plan" on every page load', () => {
        // Before the fetch lands `can` is false for everything and lockReason
        // would call every gated section 'ceiling'. That is not an answer yet.
        asCommunityOrg();
        entitlementsMock.loading = true;
        renderSidebar({ user: { isAdmin: true, permissions: [] }, hasPermission: (p) => ['manage_agents', 'manage_skills', 'manage_knowledge'].includes(p) });
        openStudioFlyout();
        expect(document.querySelectorAll('[data-locked="true"]').length).toBe(0);
        for (const id of ['webpages', 'apps', 'meetingNotes', 'solutions', 'skills']) {
            expect(screen.queryByTestId(`nav-studio-${id}`), id).toBeNull();
        }
        expect(screen.queryByText('Available on a higher plan')).toBeNull();
        // The always-on sections are unaffected.
        expect(screen.getByTestId('nav-studio-agents')).toBeTruthy();
    });

    it('a failed entitlements fetch locks nothing either', () => {
        asCommunityOrg();
        entitlementsMock.error = 'HTTP 503';
        renderSidebar({ user: { isAdmin: true, permissions: [] }, hasPermission: () => false });
        openStudioFlyout();
        expect(document.querySelectorAll('[data-locked="true"]').length).toBe(0);
        expect(screen.queryByText('Available on a higher plan')).toBeNull();
    });

    it('een module zonder eigen label() krijgt haar id als naam — nooit een lege rij', () => {
        // The flyout once kept its own copy of studioSectionLabel, without the fallback of
        // the shared version. A describer without label() and without labelKey asked
        // `t(undefined)` there, and then there was a row with no name in the menu.
        runtimeMock.apps = [{ id: 'uptime', runtime: true, gate: () => true, urlSegment: 'uptime' }];
        renderSidebar();
        openStudioFlyout();
        expect(screen.getByTestId('nav-studio-uptime').textContent).toContain('uptime');
    });

    it('a runtime module whose id equals a first-party key never wears that key\'s count', async () => {
        fetchMock.mockImplementation(async (url) => (String(url).endsWith('/api/studio/counts')
            ? { ok: true, json: async () => ({ counts: { agents: 5 }, makers: 1 }) }
            : { ok: false }));
        runtimeMock.apps = [{ id: 'agents', runtime: true, gate: () => true, label: () => 'Agents (module)', urlSegment: 'mod-agents' }];
        renderSidebar();
        openStudioFlyout();
        // The first-party Agents row (AI group) shows its number…
        const ai = screen.getByTestId('flyout-group-ai');
        expect((await screen.findByTestId('nav-studio-agents-count')).textContent).toBe('5');
        expect(ai.querySelector('[data-testid="nav-studio-agents-count"]')).toBeTruthy();
        // …the module (Add-ons group) shows none: it has no countKey, and its
        // id must not fall back onto the first-party key.
        const modules = screen.getByTestId('flyout-group-modules');
        expect(modules.textContent).toContain('Agents (module)');
        expect(modules.querySelector('[data-testid$="-count"]')).toBeNull();
        expect(screen.getAllByTestId('nav-studio-agents-count').length).toBe(1);
    });

    it('renders the per-section count once /api/studio/counts answers, and nothing for an omitted key', async () => {
        fetchMock.mockImplementation(async (url) => (String(url).endsWith('/api/studio/counts')
            ? { ok: true, json: async () => ({ counts: { automations: 9, agents: 5, knowledge: 0 }, makers: 3 }) }
            : { ok: false }));
        renderSidebar();
        openStudioFlyout();
        expect((await screen.findByTestId('nav-studio-aiTasks-count')).textContent).toBe('9');
        expect(screen.getByTestId('nav-studio-agents-count').textContent).toBe('5');
        // Zero is a number too — "Knowledge 0" is information.
        expect(screen.getByTestId('nav-studio-knowledge-count').textContent).toBe('0');
        // A key the server left out (a kind this caller may not see) renders
        // no number at all — absent until known, never a dash or a skeleton.
        expect(screen.queryByTestId('nav-studio-apps-count')).toBeNull();
        expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/studio/counts'))).toBe(true);
    });

    it('does not poll counts for a user without a Studio row', () => {
        renderSidebar({ user: { permissions: ['use_notebooks'] }, hasPermission: holds(['use_notebooks']) });
        expect(screen.queryByTestId('nav-studio')).toBeNull();
        expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/studio/counts'))).toBe(false);
    });

    it('navigates to studio/<urlSegment> and closes the panel when a section is picked', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        openStudioFlyout();
        await user.click(screen.getByTestId('nav-studio-skills'));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/skills');
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
        openStudioFlyout();
        await user.click(screen.getByTestId('nav-studio-aiTasks'));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/automations');
    });

    it('toggles via the row, opens on hover, closes on Escape, keeps the tour anchor', async () => {
        const user = userEvent.setup();
        const { container } = renderSidebar();
        const row = container.querySelector('[data-tour="nav-studio"]');
        expect(row).toBeTruthy();
        // Click toggles. A bare click event: user.click would hover first, and hover opens the flyout.
        fireEvent.click(row);
        expect(screen.getByTestId('flyout-studio')).toBeTruthy();
        await user.click(row);
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
        // Hovering the wrapper opens too (React derives onMouseEnter from
        // native mouseover, which is what fireEvent.mouseOver dispatches).
        await user.hover(row.parentElement);
        expect(screen.getByTestId('flyout-studio')).toBeTruthy();
        // Escape dismisses.
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByTestId('flyout-studio')).toBeNull();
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

    it('keeps the Studio rail on the Approvals slice, which the rail lists', () => {
        // The rail has its own Approvals row: opening it from there used to
        // swap the rail for the chat sidebar, so the page left Studio.
        renderSidebar({ currentPage: 'studio', studioRoute: { section: 'approvals', id: null } });
        expect(screen.getByTestId('studio-rail')).toBeTruthy();
        expect(screen.queryByTestId('sidebar')).toBeNull();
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
    const flyoutRows = () => [...document.querySelectorAll('[data-testid^="nav-studio-"]')]
        .map((el) => el.getAttribute('data-testid'))
        .filter((id) => /^nav-studio-[A-Za-z]+$/.test(id))
        .map((id) => id.slice('nav-studio-'.length));

    it('use_meeting_notes (Meeting Notes on for them): a Meetings row, and no Studio row', () => {
        renderSidebar(member(['page_chat', 'use_meeting_notes']));
        expect(screen.queryByTestId('nav-studio')).toBeNull();
        expect(screen.getByTestId('nav-meetings')).toBeTruthy();
    });

    it('Meeting Notes on for them but the PERMISSION missing: no Studio row', () => {
        // The licence and the programme pass; the role says no.
        renderSidebar(member(['page_chat', 'use_notebooks']));
        expect(screen.queryByTestId('nav-studio')).toBeNull();
    });

    it('use_notebooks only: no Studio row — notebooks are a document type, opened from Documents', () => {
        renderSidebar(member(['use_notebooks']));
        expect(screen.queryByTestId('nav-studio')).toBeNull();
        expect(screen.getByTestId('nav-documents')).toBeTruthy();
    });

    it('nothing at all: no Studio row, and no counts poll', () => {
        renderSidebar(member([]));
        expect(screen.queryByTestId('nav-studio')).toBeNull();
        expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/studio/counts'))).toBe(false);
    });

    it('the default Member role (datatables, approvals, apps, forms, notebooks) gets no Studio: Datatables is for automation builders', () => {
        // server/config/orgRoles.json `member`: use_datatables alone opens
        // nothing — a table is rows automations keep, and they build none.
        renderSidebar(member(['use_notebooks', 'use_datatables', 'use_approvals', 'use_apps', 'use_forms']));
        expect(screen.queryByTestId('nav-studio')).toBeNull();
    });

    it('someone who builds automations gets Datatables with them', () => {
        renderSidebar(member(['use_datatables', 'use_automations']));
        openStudioFlyout();
        expect(flyoutRows().sort()).toEqual(['aiTasks', 'datatables', 'forms', 'runs']);
    });

    it('a section that is only LOCKED for them earns no Studio row', () => {
        // Community org: the role opens Meeting Notes, the plan does not. A
        // signpost is not a door, so there is nothing of theirs to open.
        asCommunityOrg();
        renderSidebar(member(['use_meeting_notes']));
        expect(screen.queryByTestId('nav-studio')).toBeNull();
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
        renderSidebar();
        openStudioFlyout();
        expect(flyoutRows().sort()).toEqual([
            'agents', 'aiTasks', 'apps', 'datatables', 'forms', 'knowledge',
            'playbooks', 'runs', 'skills', 'solutions',
        ]);
    });
});

// Approvals is not a sidebar row: what waits is in the Cowork count, in
// Cowork's "Waiting for you" and in the bell. The Studio rail still lists it,
// for someone who is part of an approval; these cases read that entry.
describe('Sidebar — Approvals: no row here, an entry on the Studio rail', () => {
    beforeEach(resetSidebarMocks);

    const onStudio = { currentPage: 'studio', studioRoute: { section: 'agents', id: null } };

    it('is never a row of the sidebar, waiting or not', async () => {
        serve({ facets: { status: { pending: 3, approved: 1 } } });
        renderSidebar();
        await waitFor(() => expect(storeMock.data['sidebar_has_approvals']).toBe('1'));
        expect(screen.queryByTestId('nav-approvals')).toBeNull();
    });

    it('is listed on the rail on any approval, pending or not, and navigates to the section', async () => {
        const user = userEvent.setup();
        // It must not depend on something being PENDING: the decided ones are
        // a record people go looking for.
        serve({ facets: { status: { approved: 2, rejected: 1 } } });
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate, ...onStudio });
        const row = await screen.findByTestId('rail-approvals');
        // Nothing waiting → no badge, but the entry is there.
        expect(row.textContent).not.toMatch(/\d/);
        await user.click(row);
        expect(onNavigate).toHaveBeenLastCalledWith('studio/approvals');
    });

    it('badges what is waiting on this person', async () => {
        serve({ facets: { status: { pending: 3, approved: 1 } } });
        renderSidebar(onStudio);
        const row = await screen.findByTestId('rail-approvals');
        await waitFor(() => expect(row.textContent).toContain('3'));
    });

    it('stays off the rail for someone who has never been in an approval', async () => {
        serve({ facets: { status: {} } });
        renderSidebar(onStudio);
        // Let the poll resolve — the entry must not appear afterwards either.
        await waitFor(() => expect(storeMock.data['sidebar_has_approvals']).toBe('0'));
        expect(screen.queryByTestId('rail-approvals')).toBeNull();
    });

    it('asks org-wide before taking the entry away from an org admin', async () => {
        // An admin's own inbox being empty is not an empty section: they browse
        // the whole organisation's record, and that is the entry's whole point
        // for them.
        serve({ facets: { status: {} }, orgFacets: { status: { approved: 4 } } });
        renderSidebar({ user: { orgRole: 'org_admin', organizationId: 'org-1', permissions: [] }, ...onStudio });
        expect(await screen.findByTestId('rail-approvals')).toBeTruthy();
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

    it('is on the rail straight away from the remembered answer, before the poll lands', () => {
        // No reshuffle on every load: the entry is drawn in the shape it had
        // last time and only corrected if the answer actually changed.
        storeMock.data['sidebar_has_approvals'] = '1';
        renderSidebar(onStudio);
        expect(screen.getByTestId('rail-approvals')).toBeTruthy();
    });

    it('goes away when the org role does not grant use_approvals', () => {
        // The licence says this installation sells approvals; the role says
        // whether this person is one of the people who handle them.
        storeMock.data['sidebar_has_approvals'] = '1';
        renderSidebar({ hasPermission: (p) => p !== 'use_approvals', ...onStudio });
        expect(screen.getByTestId('studio-rail')).toBeTruthy();
        expect(screen.queryByTestId('rail-approvals')).toBeNull();
    });

    it('goes away without the approvals licence', () => {
        licenseMock.hasFeature = (f) => f !== 'approvals';
        storeMock.data['sidebar_has_approvals'] = '1';
        renderSidebar(onStudio);
        expect(screen.getByTestId('studio-rail')).toBeTruthy();
        expect(screen.queryByTestId('rail-approvals')).toBeNull();
    });
});

describe('Sidebar — Apps flyout (published apps)', () => {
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

    it('lists published apps (accessible ∪ own, drafts excluded) under All apps', async () => {
        renderSidebar();
        await openAppsFlyout();
        expect(await screen.findByTestId('nav-app-a1')).toBeTruthy();
        expect(screen.getByTestId('nav-app-a2')).toBeTruthy();
        expect(screen.queryByTestId('nav-app-a3')).toBeNull();
        expect(screen.getByTestId('nav-apps-all')).toBeTruthy();
        // The app's own description renders under its name.
        expect(screen.getByText('Turn a PO into a quote')).toBeTruthy();
    });

    it('navigates to the directory and to a single app', async () => {
        const user = userEvent.setup();
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        await openAppsFlyout();
        await screen.findByTestId('nav-app-a1');
        await user.click(screen.getByTestId('nav-apps-all'));
        expect(onNavigate).toHaveBeenLastCalledWith('apps');
        await openAppsFlyout();
        await user.click(await screen.findByTestId('nav-app-a1'));
        expect(onNavigate).toHaveBeenLastCalledWith('apps/a1');
    });

    it('goes away when the org role does not grant use_apps', async () => {
        renderSidebar({ hasPermission: (p) => p !== 'use_apps' });
        expect(studioAppsApi.listAccessible).not.toHaveBeenCalled();
        expect(screen.queryByTestId('nav-toolbox')).toBeNull();
    });

    it('is not listed at all when nothing is published for this person', async () => {
        // Drafts do not count — the row IS the published-apps directory, and a
        // builder still reaches App Studio through Studio → Apps.
        studioAppsApi.listAccessible.mockResolvedValue({ apps: [{ id: 'a3', name: 'Draft thing', isPublished: false }] });
        studioAppsApi.listMine.mockResolvedValue({ apps: [] });
        renderSidebar();
        await waitFor(() => expect(storeMock.data['sidebar_has_apps']).toBe('0'));
        expect(screen.queryByTestId('nav-toolbox')).toBeNull();
    });

    it('keeps the row through a failed load rather than emptying the menu', async () => {
        storeMock.data['sidebar_has_apps'] = '1';
        studioAppsApi.listAccessible.mockRejectedValue(new Error('offline'));
        studioAppsApi.listMine.mockRejectedValue(new Error('offline'));
        renderSidebar();
        expect(screen.getByTestId('nav-toolbox')).toBeTruthy();
        await waitFor(() => expect(storeMock.data['sidebar_has_apps']).toBe('1'));
        expect(screen.getByTestId('nav-toolbox')).toBeTruthy();
    });
});

// Forms has no row of its own: it is the second half of the Apps row (and a
// tab of the Apps page). Sidebar.forms.test.jsx covers what the panel lists.
describe('Sidebar — forms under the one Apps row', () => {
    beforeEach(resetSidebarMocks);

    it('gives someone with only forms the Apps row, which lists them', async () => {
        serve({ forms: [{ id: 'f1', title: 'Leave request', description: 'Ask for time off', live: true }] });
        renderSidebar();
        // A bare click event: user.click would hover first, and hover opens the flyout, so the click would close it.
        fireEvent.click(await screen.findByTestId('nav-toolbox'));
        expect(screen.getByTestId('nav-forms-all')).toBeTruthy();
        expect(screen.getByTestId('nav-form-f1')).toBeTruthy();
        expect(screen.queryByTestId('nav-forms')).toBeNull();
    });

    it('lists apps and forms in one panel, under a heading each', async () => {
        serve({ forms: [{ id: 'f1', title: 'Leave request', live: true }] });
        studioAppsApi.listAccessible.mockResolvedValue({ apps: [{ id: 'a1', name: 'Quote intake', isPublished: true }] });
        renderSidebar();
        await waitFor(() => expect(storeMock.data['sidebar_has_forms']).toBe('1'));
        await waitFor(() => expect(storeMock.data['sidebar_has_apps']).toBe('1'));
        fireEvent.click(screen.getByTestId('nav-toolbox'));
        expect(within(screen.getByTestId('flyout-group-apps')).getByTestId('nav-app-a1')).toBeTruthy();
        expect(within(screen.getByTestId('flyout-group-forms')).getByTestId('nav-form-f1')).toBeTruthy();
    });

    it('is lit on the forms pages too', async () => {
        storeMock.data['sidebar_has_forms'] = '1';
        renderSidebar({ currentPage: 'forms' });
        expect(screen.getByTestId('nav-toolbox')).toHaveAttribute('aria-current', 'page');
    });

    it('goes away when the org role does not grant use_forms', async () => {
        serve({ forms: [{ id: 'f1', title: 'Leave request', live: true }] });
        renderSidebar({ hasPermission: (p) => p !== 'use_forms' });
        expect(screen.queryByTestId('nav-toolbox')).toBeNull();
    });

    it('stays out of the menu when the organisation has published none', async () => {
        serve({ forms: [] });
        renderSidebar();
        await waitFor(() => expect(storeMock.data['sidebar_has_forms']).toBe('0'));
        expect(screen.queryByTestId('nav-toolbox')).toBeNull();
    });
});

describe('Sidebar — the Studio entry', () => {
    beforeEach(resetSidebarMocks);

    it('opens the first section that actually passed its gate', async () => {
        const user = userEvent.setup();
        licenseMock.hasFeature = () => false;
        const onNavigate = vi.fn();
        renderSidebar({
            onNavigate,
            user: { isAdmin: true, permissions: [] },
            hasPermission: (p) => p === 'manage_agents',
        });
        // A bare click event: user.click would hover first, and hover opens the flyout, so the click would close it.
        fireEvent.click(screen.getByTestId('nav-studio'));
        await user.click(screen.getByTestId('nav-studio-agents'));
        expect(onNavigate).toHaveBeenLastCalledWith('studio/agents');
    });

    it('is not listed when the org role grants no Studio section', () => {
        // A Member: no builder permission, so every section's gate says no even
        // on a full licence, and a row opening an empty panel is worse than no
        // row. Their Apps row is unaffected.
        renderSidebar({
            user: { orgRole: 'member', permissions: ['use_notebooks', 'use_datatables', 'use_approvals'] },
            hasPermission: (p) => ['use_notebooks', 'use_datatables', 'use_approvals'].includes(p),
        });
        expect(screen.queryByTestId('nav-studio')).toBeNull();
    });

    it('is not listed when no section passes its gate', () => {
        // The permission says this person may build; the sections say there is
        // nothing here to build with. A row opening an empty panel is worse
        // than no row.
        registryMock.apps = [];
        renderSidebar();
        expect(screen.queryByTestId('nav-studio')).toBeNull();
    });
});
