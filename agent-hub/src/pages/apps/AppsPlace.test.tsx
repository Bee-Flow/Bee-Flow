// The Apps place (./AppsPlace.tsx): apps and forms as two tabs of one page,
// for someone who has both; either directory alone for everyone else.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import EntitlementsContext from '@/components/licensing/EntitlementsContext';
import LicenseContext from '@/components/licensing/LicenseContext';
import AppsPlace, { type AppsTab } from './AppsPlace';

type LicenseValue = React.ComponentProps<typeof LicenseContext.Provider>['value'];
type EntitlementsValue = React.ComponentProps<typeof EntitlementsContext.Provider>['value'];

const USER = { id: 'u1', canUseFeature: { automations: true } };
const ALL = ['use_apps', 'use_forms'];

function renderPlace({ tab = 'apps' as AppsTab, permissions = ALL, licensed = true, onNavigate = vi.fn() } = {}) {
    const license = { hasFeature: () => licensed } as unknown as LicenseValue;
    const entitlements = { can: () => licensed } as unknown as EntitlementsValue;
    render(
        <LicenseContext.Provider value={license}>
            <EntitlementsContext.Provider value={entitlements}>
                <AppsPlace tab={tab} user={USER} hasPermission={(p) => permissions.includes(p)} onNavigate={onNavigate}>
                    <p>the {tab} directory</p>
                </AppsPlace>
            </EntitlementsContext.Provider>
        </LicenseContext.Provider>,
    );
    return { onNavigate, user: userEvent.setup() };
}

describe('the Apps place', () => {
    it('shows Apps and Forms as tabs of one page, on the tab of its address', () => {
        renderPlace({ tab: 'forms' });
        expect(screen.getByRole('tablist', { name: 'Apps and forms' })).toBeVisible();
        expect(screen.getByRole('tab', { name: 'Forms' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tab', { name: 'Apps' })).toHaveAttribute('aria-selected', 'false');
        expect(screen.getByRole('tabpanel', { name: 'Forms' })).toHaveTextContent('the forms directory');
    });

    it('goes to the other tab by its own address', async () => {
        const { user, onNavigate } = renderPlace({ tab: 'apps' });
        await user.click(screen.getByRole('tab', { name: 'Forms' }));
        expect(onNavigate).toHaveBeenCalledWith('forms');
        await user.click(screen.getByRole('tab', { name: 'Apps' }));
        expect(onNavigate).toHaveBeenCalledTimes(1);
    });

    it('switches from the keyboard too', async () => {
        const { user, onNavigate } = renderPlace({ tab: 'apps' });
        screen.getByRole('tab', { name: 'Apps' }).focus();
        await user.keyboard('{ArrowRight}');
        expect(onNavigate).toHaveBeenCalledWith('forms');
    });

    it('heads the page like every place, once: the directories below have no title of their own', () => {
        renderPlace({ tab: 'apps' });
        expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Apps']);
    });

    it.each([
        ['forms only', ['use_forms'], true],
        ['apps only', ['use_apps'], true],
        ['neither licence', ALL, false],
    ])('is the directory alone, without tabs, with %s', (_name, permissions, licensed) => {
        renderPlace({ permissions, licensed });
        expect(screen.queryByRole('tablist')).toBeNull();
        expect(screen.getByText('the apps directory')).toBeVisible();
    });
});
