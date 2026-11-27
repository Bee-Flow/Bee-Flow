import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Characterisation of the settings nav ROWS — the presentation half of the
 * module. The routing half (ids, order, the phone subset as a real subset of
 * SETTINGS_TOP_LEVEL_TAB_IDS) is already frozen by
 * authedApp/settingsRoutes.test.js and is deliberately not repeated here.
 *
 * What is pinned instead is what a user actually sees for each addressable
 * section — the resolved English label and a rendered icon — plus the branch
 * that no shipped configuration reaches: an addressable segment with no
 * presentation row. That branch does not throw (a throw would take the whole
 * settings screen down); it logs and renders a placeholder, and the label it
 * places there is a key that is not in the catalogue.
 *
 * No i18n mock: t() resolves against the real EN catalogue, so the strings
 * asserted below are the strings on screen.
 */

import {
    MOBILE_EXTRA_TABS,
    MOBILE_VISIBLE_TOP_TABS,
    NAV_ITEMS,
    SETTINGS_DESKTOP_ONLY_TABS,
    SETTINGS_NAV_ROW_IDS,
    SETTINGS_SECTION_IDS,
} from './settingsNavItems';
import { useTranslation, type TranslateFn } from '../../hooks/useTranslation';

/** Resolve a labelKey exactly the way the sidebar does. */
function useT() {
    let t: TranslateFn | undefined;
    const Probe = () => { ({ t } = useTranslation()); return null; };
    render(<Probe />);
    return t as TranslateFn;
}

afterEach(() => { vi.resetModules(); vi.doUnmock('../../authedApp/settingsRoutes'); });

describe('settingsNavItems — the label a row shows', () => {
    it('has five sections, each with its English label', () => {
        const t = useT();
        const labels = Object.fromEntries(NAV_ITEMS.map(i => [i.id, t(i.labelKey)]));
        expect(labels).toEqual({
            // The labels changed with the redesign, the segments did not:
            // /app/settings/preferences is Account, /memory Bee and privacy.
            preferences: 'Account',
            appearance: 'Appearance',
            memory: 'Bee and privacy',
            notifications: 'Notifications',
            integrations: 'Connections',
        });
    });

    it('leaves Help and Learn out: they are pages of their own', () => {
        expect(SETTINGS_SECTION_IDS).toEqual(['preferences', 'appearance', 'memory', 'notifications', 'integrations']);
        expect(SETTINGS_NAV_ROW_IDS).not.toContain('learning');
        expect(SETTINGS_NAV_ROW_IDS).not.toContain('help_support');
    });

    it('renders each row icon as a 15px svg', () => {
        for (const item of NAV_ITEMS) {
            const { container, unmount } = render(<div>{item.icon}</div>);
            const svg = container.querySelector('svg') as SVGSVGElement;
            expect(svg, `${item.id} has no renderable icon`).toBeTruthy();
            expect(svg.getAttribute('width')).toBe('15');
            expect(svg.getAttribute('height')).toBe('15');
            unmount();
        }
    });

    it('carries nothing but id, labelKey and icon — routing is not repeated on the row', () => {
        for (const item of NAV_ITEMS) {
            expect(Object.keys(item).sort()).toEqual(['icon', 'id', 'labelKey']);
        }
        expect(SETTINGS_NAV_ROW_IDS).not.toContain('security');
        expect(SETTINGS_DESKTOP_ONLY_TABS).toEqual(['learning']);
        // Connections has tiles that work on a phone; Help is there too.
        expect(MOBILE_VISIBLE_TOP_TABS).toContain('integrations');
        expect(MOBILE_VISIBLE_TOP_TABS).toContain('help_support');
    });

    /* The phone trim has a second half: ids a phone reaches that are not
     * top-level tabs at all. It exists for exactly one section — Compliance —
     * and the pair of assertions below is what keeps it that way: the extra id
     * must NOT be a top-level tab (otherwise it belongs in the list above and
     * the exception is dead weight), and it must not silently grow. */
    it('lets Compliance — and only Compliance — through as a non-top-level phone tab', () => {
        expect(MOBILE_EXTRA_TABS).toEqual(['org_compliance']);
        for (const id of MOBILE_EXTRA_TABS) {
            expect(MOBILE_VISIBLE_TOP_TABS).not.toContain(id);
            expect(SETTINGS_NAV_ROW_IDS).not.toContain(id);
        }
    });
});

describe('settingsNavItems — an addressable segment with no presentation row', () => {
    /** Rebuild the module against a doctored tab list. */
    async function buildWith(tabIds: string[]) {
        vi.resetModules();
        vi.doMock('../../authedApp/settingsRoutes', () => ({
            SETTINGS_TOP_LEVEL_TAB_IDS: tabIds,
            SETTINGS_PAGE_TABS: ['learning', 'help_support'],
        }));
        const errors: string[] = [];
        const spy = vi.spyOn(console, 'error').mockImplementation((...args) => { errors.push(args.join(' ')); });
        const mod = await import('./settingsNavItems');
        spy.mockRestore();
        return { mod, errors };
    }

    it('logs instead of throwing, and renders a placeholder row', async () => {
        const { mod, errors } = await buildWith(['preferences', 'ghost_section']);

        // Importing does NOT throw: a throw here takes the whole settings
        // screen down, which is worse than one visibly wrong row.
        expect(mod.NAV_ITEMS.map(i => i.id)).toEqual(['preferences', 'ghost_section']);
        expect(errors).toEqual([
            "[Settings] 'ghost_section' is addressable but has no nav row — add one in settingsNavItems.tsx",
        ]);

        const ghost = mod.NAV_ITEMS[1];
        expect(ghost.labelKey).toBe('settings.ghost_section');
        const { container } = render(<div>{ghost.icon}</div>);
        expect(container.querySelector('svg')).toBeTruthy();
    });

    it('shows the placeholder row as a raw key on screen (wart)', async () => {
        // The derived key `settings.<id>` is not in the catalogue, so t()
        // falls all the way through to the key itself — the placeholder row
        // reads "settings.ghost_section" in the sidebar, in every language.
        const { mod } = await buildWith(['preferences', 'ghost_section']);
        const t = useT();
        expect(t(mod.NAV_ITEMS[1].labelKey)).toBe('settings.ghost_section');
    });

    it('keeps the phone subset derived from the doctored list too', async () => {
        const { mod } = await buildWith(['preferences', 'integrations', 'ghost_section']);
        // Unknown ids stay visible on a phone: the subtraction only removes
        // the named desktop-only tab.
        expect(mod.MOBILE_VISIBLE_TOP_TABS).toEqual(['preferences', 'integrations', 'ghost_section']);
    });
});
