import { renderWithClient as render } from '@/test/render';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The chrome around the grid: the 48px header (APPS-14), the counted pill
 * (APPS-02), the way to the build side (APPS-03) and the failure strip's
 * colours (APPS-14 again).
 *
 * Two reasons this suite is not in AppsHomePage.test.jsx. The shared
 * translator stub does NOT interpolate, so "{count} published" would never
 * become "3 published" under it — and a counted pill is precisely the thing
 * that has to. And the Studio button hangs off two licensing contexts that
 * this file mocks per test; the other suite must keep rendering as it does
 * for a reader with no provider above the page at all.
 */
const t = (key: string, fallbackOrParams?: string | TranslateParams, paramsArg?: TranslateParams | null) => {
    const hasFallback = typeof fallbackOrParams === 'string';
    const params = hasFallback ? paramsArg : fallbackOrParams;
    const value = hasFallback ? fallbackOrParams : key;
    return String(value).replace(
        /\{(\w+)\}/g,
        (whole, name) => (params && name in params ? String(params[name]) : whole),
    );
};
const translation = { t, locale: 'en', setLocale: () => {}, isLoading: false, strings: {} };
vi.mock('../../hooks/useTranslation', () => ({
    default: () => translation,
    useTranslation: () => translation,
    TranslationProvider: ({ children }: { children?: ReactNode }) => children,
}));

// The two gates behind "Build in Studio", flipped per test.
const gate = { licence: false, capability: false };
vi.mock('../../components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: (id: string) => gate.licence && id === 'app_studio' }),
}));
vi.mock('../../components/licensing/EntitlementsContext', () => ({
    useEntitlements: () => ({ can: (id: string) => gate.capability && id === 'app_studio' }),
}));

vi.mock('../../components/admin/Studio/AppStudio/studioAppsApi', () => {
    const studioAppsApi = { listAccessible: vi.fn(), listMine: vi.fn() };
    return { default: studioAppsApi, studioAppsApi };
});

import AppsHomePage from './AppsHomePage';
import { studioAppsApi } from '../../components/admin/Studio/AppStudio/studioAppsApi';
import scopedStorage from '../../utils/scopedStorage';
import type { TranslateParams } from '@/hooks/useTranslation';
import type { ReactNode } from 'react';
import { asMock } from '@/test/mocks';

const app = (id: string, extra = {}) => ({ id, name: `App ${id}`, isPublished: true, ...extra });

beforeEach(() => {
    vi.clearAllMocks();
    gate.licence = false;
    gate.capability = false;
    asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [] });
    asMock(studioAppsApi.listMine).mockResolvedValue({ apps: [] });
    localStorage.clear();
    scopedStorage.setCurrentUser(null);
});

describe('AppsHomePage header', () => {
    it('is pinned to the 48px header height every screen keeps', async () => {
        asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [app('a1')] });
        render(<AppsHomePage />);
        await screen.findByText('App a1');

        // jsdom loads no CSS, so nothing here can MEASURE 48px. What it can
        // do is refuse the failure this test is for: a second height class
        // sitting next to the first, where "contains h-12" would still pass
        // and the header would be whatever the later class says.
        const heights = (screen.getByTestId('apps-toolbar').className.match(/(^|\s)h-\S+/g) || [])
            .map((c) => c.trim());
        expect(heights).toEqual(['h-12']);
    });

    it('leaves the title to the page header around it (AppsPlace): one "Apps" heading per page', async () => {
        asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [app('a1')] });
        render(<AppsHomePage />);
        await screen.findByText('App a1');
        expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    });

    it('counts the apps in the directory next to the title', async () => {
        asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [app('a1'), app('a2'), app('a3')] });
        render(<AppsHomePage />);
        await screen.findByText('App a1');

        expect(screen.getByText('3 published')).toBeInTheDocument();
    });

    it('keeps counting the whole directory while a chip narrows the grid', async () => {
        const user = userEvent.setup();
        asMock(studioAppsApi.listAccessible).mockResolvedValue({
            apps: [app('a1', { category: 'sales' }), app('a2'), app('a3')],
        });
        render(<AppsHomePage />);
        await screen.findByText('App a1');

        await user.click(screen.getByRole('button', { name: 'Sales' }));

        // The pill answers "how many apps may I open", which a filter does
        // not change. The grid below already shows what the chip did.
        expect(screen.getByText('3 published')).toBeInTheDocument();
    });

    it('counts nothing when there is nothing to count', async () => {
        render(<AppsHomePage />);
        await screen.findByText(/When a colleague publishes an application for you/i);
        expect(screen.queryByText(/published/)).not.toBeInTheDocument();
    });
});

describe('AppsHomePage — open only', () => {
    it('offers no way to the build side, also to a reader who may build: that is Studio, from the sidebar switch', async () => {
        gate.licence = true;
        gate.capability = true;
        asMock(studioAppsApi.listAccessible).mockResolvedValue({ apps: [app('a1')] });
        render(<AppsHomePage mayManageApps />);
        await screen.findByText('App a1');
        expect(screen.queryByRole('link', { name: 'Build in Studio' })).not.toBeInTheDocument();
    });
});

describe('AppsHomePage failure strip', () => {
    it('paints itself from the status tokens instead of two hard-coded reds', async () => {
        asMock(studioAppsApi.listAccessible).mockRejectedValue(new Error('boom'));
        render(<AppsHomePage />);
        const alert = await screen.findByRole('alert');

        const style = alert.getAttribute('style') || '';
        // The pairing index.css defines for every status chip: a tint of the
        // raw token for the field, the darker -ink for the words.
        expect(style).toContain('var(--error)');
        expect(style).toContain('var(--error-ink)');
        // Any raw colour, not the two reds that happened to be there before.
        expect(style).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
        expect(style).not.toMatch(/\brgba?\(/);
    });
});
