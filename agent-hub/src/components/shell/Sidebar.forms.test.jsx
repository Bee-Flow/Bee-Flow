import { render as rtlRender, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Forms under More: where a published form is actually found. Forms has no row
 * of its own unless the person keeps it in the menu. The directory at
 * /app/forms is the full list; the menu only leads there.
 *
 * Forms is LISTED only once there is one this person can fill in (or it was
 * listed last time: the answer is remembered per browser, see readNavHas in
 * sidebarTokens), and only when the org role grants use_forms.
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
vi.mock('./NavLink', () => ({
    default: ({ children, onNavigate, onClick, ...p }) => (
        <a {...p} onClick={(e) => { e.preventDefault(); onClick?.(e); onNavigate?.(); }}>{children}</a>
    ),
}));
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

const onForms = (props = {}) => renderSidebar({ currentPage: 'forms', ...props });
const openMore = () => userEvent.click(screen.getByTestId('nav-more'));

describe('Sidebar — forms under More', () => {
    beforeEach(() => {
        cleanup();
        // Webpages have a line of their own under More; this file is about forms.
        licenseMock.hasFeature = (f) => f !== 'webpages';
        fetchMock.impl = async () => ({ ok: false });
        storeMock.data = {};
    });

    it('opens the forms from its line', async () => {
        serveForms([form('f1', 'Offerte-controle')]);
        const onNavigate = vi.fn();
        renderSidebar({ onNavigate });
        await openMore();
        await userEvent.click(await screen.findByTestId('more-forms'));
        expect(onNavigate).toHaveBeenCalledWith('forms');
    });

    it('lists the directory only, not the forms themselves: the page shows them (nothing twice)', async () => {
        serveForms([form('f1', 'Offerte-controle')]);
        onForms();
        await openMore();
        expect(await screen.findByTestId('more-forms')).toHaveAttribute('aria-current', 'page');
        expect(screen.queryByText('Offerte-controle')).toBeNull();
    });

    it('is not listed for forms this person cannot open: shared with others, or not live', async () => {
        serveForms([form('f1', 'For the board', { canOpen: false }), form('f2', 'Paused', { live: false })]);
        renderSidebar();
        await waitFor(() => expect(storeMock.data.sidebar_has_forms).toBe('0'));
        await openMore();
        expect(screen.queryByTestId('more-forms')).toBeNull();
    });

    it('keeps the line when the forms list cannot be fetched', async () => {
        // A failed load must not take the line away: it is drawn from the last remembered answer
        // ("there were forms") and only corrected by a load that actually answered.
        storeMock.data.sidebar_has_forms = '1';
        fetchMock.impl = async () => ({ ok: false });
        onForms();
        await openMore();
        expect(await screen.findByTestId('more-forms')).toBeTruthy();
    });

    it('is absent altogether on an install without the automations licence', async () => {
        serveForms([form('f1', 'Offerte-controle')]);
        licenseMock.hasFeature = (f) => f !== 'automations' && f !== 'webpages';
        onForms();
        await openMore();
        expect(screen.queryByTestId('more-forms')).toBeNull();
    });
});
