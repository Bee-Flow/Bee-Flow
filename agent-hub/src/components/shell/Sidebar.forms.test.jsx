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


    it('opens the Apps side from the switch; its Forms section opens the forms', async () => {
        const user = userEvent.setup();
        serveForms([form('f1', 'Offerte-controle')]);
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        await user.click(await screen.findByTestId('workspace-switch-apps'));
        expect(onNavigate).toHaveBeenCalledWith(expect.stringMatching(/^(apps|forms|webpages|meetings)$/));
        onNavigate.mockClear();
        onForms({ onNavigate });
        await user.click(await screen.findByTestId('nav-toolbox-forms'));
        expect(onNavigate).toHaveBeenCalledWith('forms');
    });

    it('lists the sections only, not the forms themselves: the page shows them (nothing twice)', async () => {
        serveForms([form('f1', 'Offerte-controle')]);
        onForms();
        expect(await screen.findByTestId('nav-toolbox-forms')).toHaveAttribute('aria-current', 'page');
        expect(screen.queryByTestId('nav-form-f1')).toBeNull();
    });

    it('keeps the Forms section when the forms list cannot be fetched', async () => {
        // A failed load must not take the section away: it is drawn from the last remembered answer
        // ("there were forms") and only corrected by a load that actually answered.
        storeMock.data.sidebar_has_forms = '1';
        fetchMock.impl = async () => ({ ok: false });
        onForms();
        expect(await screen.findByTestId('nav-toolbox-forms')).toBeTruthy();
    });

    it('is absent altogether on an install without the automations licence', async () => {
        serveForms([form('f1', 'Offerte-controle')]);
        licenseMock.hasFeature = (f) => f !== 'automations' && f !== 'webpages';
        onForms();
        expect(screen.queryByTestId('nav-toolbox-forms')).toBeNull();
    });
});
