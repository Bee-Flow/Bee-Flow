import { render as rtlRender, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Forms in the sidebar's Apps row — where a published form is actually found.
 * Forms has no row of its own: apps and forms share the one "Apps" row (and
 * the Apps page, where Forms is a tab). Here nothing is published as an app,
 * so the row's panel is the forms alone.
 *
 * The directory at /app/forms is the full list; this menu is the shortcut, and
 * it has to choose: at most five, "the ones YOU open" first (formRecents),
 * newest-published as the fallback.
 *
 * Since the role/visibility merge the row is also LISTED only once the
 * organisation has published a form (or it was listed last time — the answer
 * is remembered per browser, see readNavHas in sidebarTokens), and only when
 * the org role grants use_forms. The cases below serve a published form and
 * wait for the row rather than assuming it is there on first paint.
 *
 * Characterisation only (FRM-0).
 */

const { licenseMock, fetchMock, storeMock } = vi.hoisted(() => ({
    licenseMock: { hasFeature: () => true },
    fetchMock: { impl: async () => ({ ok: false }) },
    storeMock: { data: {} },
}));

vi.mock('../../hooks/useTranslation', () => import('@/test/useTranslationMock'));
vi.mock('../appearance/ThemeContext', () => ({ useTheme: () => ({}) }));
vi.mock('../licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: (f) => licenseMock.hasFeature(f), deploymentMode: 'cloud' }),
}));
vi.mock('../licensing/EntitlementsContext', () => ({ useEntitlements: () => ({ can: () => true }) }));
vi.mock('../../utils/helpers', () => ({
    API_BASE: '',
    authFetch: vi.fn((url) => fetchMock.impl(url)),
}));
vi.mock('../../utils/scopedStorage', () => ({
    default: {
        getItem: (k) => storeMock.data[k] ?? null,
        setItem: (k, v) => { storeMock.data[k] = v; },
    },
    // Nobody signed in as far as per-person memory goes (the admin licence tier memory reads it).
    getCurrentUser: () => null,
}));
vi.mock('./NotificationCenter', () => ({ default: () => null }));
vi.mock('./NavLink', () => ({ default: ({ children, ...p }) => <a {...p}>{children}</a> }));
vi.mock('../icons/AppIcon', () => ({ default: ({ name }) => <span data-appicon={name} /> }));
vi.mock('../../moduleRuntime/registry', () => ({ useRuntimeStudioApps: () => [] }));
vi.mock('../admin/Studio/AppStudio/studioAppsApi', () => ({
    studioAppsApi: {
        listAccessible: vi.fn(async () => ({ apps: [] })),
        listMine: vi.fn(async () => ({ apps: [] })),
    },
}));

import Sidebar from './Sidebar';
import { queryWrapper } from '../../test/queryWrapper';

// The hooks under this tree read through React Query, so every render needs
// a client above it — a fresh one per render, never the app singleton.
const render = (ui, options) => rtlRender(ui, { wrapper: queryWrapper(), ...options });

const form = (id, title, over = {}) => ({
    id, title, url: `/f/${id}`, description: `About ${title}`,
    live: true, submissions: 0, createdAt: '2026-01-01T00:00:00Z', ...over,
});

/** Answer the org-forms endpoint with `rows`, and miss on everything else. */
const serveForms = (rows) => {
    fetchMock.impl = async (url) => (String(url).includes('/api/automation/forms')
        ? { ok: true, json: async () => ({ forms: rows }) }
        : { ok: false });
};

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
    />,
);

// The forms are listed on the Apps side of the sidebar, which an Apps page (here Forms) opens.
const onForms = (props = {}) => renderSidebar({ currentPage: 'forms', ...props });

describe('Sidebar — forms on the Apps side', () => {
    beforeEach(() => {
        cleanup();
        // Webpages have a tab of their own in the Toolbox (Sidebar.helpers); this file is about forms.
        licenseMock.hasFeature = (f) => f !== 'webpages';
        fetchMock.impl = async () => ({ ok: false });
        storeMock.data = {};
    });

    it('opens the Apps side from the switch; its Forms section and "Show all" open the directory', async () => {
        const user = userEvent.setup();
        serveForms([form('f1', 'Offerte-controle')]);
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        await user.click(await screen.findByTestId('workspace-switch-apps'));
        expect(onNavigate).toHaveBeenCalledWith(expect.stringMatching(/^(apps|forms|webpages|meetings)$/));
        onNavigate.mockClear();
        onForms({ onNavigate });
        await user.click(await screen.findByTestId('sidebar-apps-all-forms'));
        expect(onNavigate).toHaveBeenCalledWith('forms');
    });

    it('lists the organisation\'s published forms by name, under a Forms heading with Show all', async () => {
        serveForms([form('f1', 'Offerte-controle'), form('f2', 'Aanmelden')]);
        onForms();

        expect(await screen.findByTestId('nav-form-f1')).toBeTruthy();
        expect(screen.getByTestId('nav-form-f2')).toBeTruthy();
        expect(screen.getByTestId('sidebar-apps-all-forms')).toBeTruthy();
        expect(screen.queryByText('About Offerte-controle')).toBeNull();
    });

    it('offers at most twelve, newest first, and leaves the rest to Show all', async () => {
        const ids = Array.from({ length: 14 }, (_, i) => `x${String(i).padStart(2, '0')}`);
        serveForms(ids.map((id, i) => form(id, `Form ${id}`, { createdAt: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00Z` })));
        onForms();

        await screen.findByTestId('nav-form-x13');
        expect(screen.queryByTestId('nav-form-x00')).toBeNull();
        expect(screen.queryByTestId('nav-form-x01')).toBeNull();
        expect(ids.slice(2).every(id => screen.getByTestId(`nav-form-${id}`))).toBe(true);
    });

    it('says so under the name when the automation behind a form is not live', async () => {
        serveForms([form('f1', 'Offerte-controle', { live: false })]);
        onForms();

        await screen.findByTestId('nav-form-f1');
        expect(screen.getByText('Not live')).toBeTruthy();
        expect(screen.queryByText('About Offerte-controle')).toBeNull();
    });

    it('opens a form in this tab and remembers the visit for next time', async () => {
        const user = userEvent.setup();
        serveForms([form('f1', 'Offerte-controle')]);
        const onNavigate = vi.fn();
        onForms({ onNavigate });

        await user.click(await screen.findByTestId('nav-form-f1'));
        expect(onNavigate).toHaveBeenCalledWith('forms/f1');
        expect(JSON.parse(storeMock.data.formRecents)).toHaveProperty('f1');
    });

    it('names an untitled form rather than rendering a blank row', async () => {
        serveForms([form('f1', '')]);
        onForms();
        expect(await screen.findByText('Untitled form')).toBeTruthy();
    });

    it('keeps the row usable when the forms list cannot be fetched', async () => {
        const user = userEvent.setup();
        // A failed load must not take the row away: it is drawn from the last
        // remembered answer ("there were forms") and only corrected by a load
        // that actually answered.
        storeMock.data.sidebar_has_forms = '1';
        fetchMock.impl = async () => ({ ok: false });
        const onNavigate = vi.fn();
        onForms({ onNavigate });

        expect(await screen.findByTestId('sidebar-apps-all-forms')).toBeTruthy();
        await user.click(screen.getByTestId('sidebar-apps-all-forms'));
        expect(onNavigate).toHaveBeenCalledWith('forms');
    });

    it('is absent altogether on an install without the automations licence', async () => {
        serveForms([form('f1', 'Offerte-controle')]);
        licenseMock.hasFeature = (f) => f !== 'automations' && f !== 'webpages';
        onForms();
        expect(screen.queryByTestId('nav-toolbox-forms')).toBeNull();
        expect(screen.queryByTestId('sidebar-apps-group-forms')).toBeNull();
    });
});
