// The Toolbox (./ToolboxPlace.tsx): apps, forms and webpages as tabs of one
// page, for someone who has two or more; a directory alone for everyone else.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type React from 'react';
import { describe, expect, it, vi } from 'vitest';
import EntitlementsContext from '@/components/licensing/EntitlementsContext';
import LicenseContext from '@/components/licensing/LicenseContext';
import ToolboxPlace, { type ToolboxTab } from './ToolboxPlace';

type LicenseValue = React.ComponentProps<typeof LicenseContext.Provider>['value'];
type EntitlementsValue = React.ComponentProps<typeof EntitlementsContext.Provider>['value'];

const USER = { id: 'u1', canUseFeature: { automations: true } };
const ALL = ['use_apps', 'use_forms'];

function renderPlace({ tab = 'apps' as ToolboxTab, permissions = ALL, licensed = true, webpages = false, onNavigate = vi.fn() } = {}) {
    const license = { hasFeature: (f: string) => (f === 'webpages' ? webpages : licensed) } as unknown as LicenseValue;
    const entitlements = { can: (c: string) => (c === 'webpages' ? webpages : licensed) } as unknown as EntitlementsValue;
    render(
        <LicenseContext.Provider value={license}>
            <EntitlementsContext.Provider value={entitlements}>
                <ToolboxPlace tab={tab} user={USER} hasPermission={(p) => permissions.includes(p)} onNavigate={onNavigate}>
                    <p>the {tab} directory</p>
                </ToolboxPlace>
            </EntitlementsContext.Provider>
        </LicenseContext.Provider>,
    );
    return { onNavigate, user: userEvent.setup() };
}

describe('Apps (the Toolbox page)', () => {
    it('shows Applications and Forms as tabs of one page, on the tab of its address', () => {
        renderPlace({ tab: 'forms' });
        expect(screen.getByRole('tablist', { name: 'What is in Apps' })).toBeVisible();
        expect(screen.getByRole('tab', { name: 'Forms' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('tab', { name: 'Applications' })).toHaveAttribute('aria-selected', 'false');
        expect(screen.getByRole('tabpanel', { name: 'Forms' })).toHaveTextContent('the forms directory');
        expect(screen.queryByRole('tab', { name: 'Webpages' })).toBeNull();
    });

    it('adds the Webpages tab for someone the webpages licence lets in, even without the right to make one', () => {
        renderPlace({ tab: 'webpages', webpages: true });
        expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Applications', 'Forms', 'Webpages']);
        expect(screen.getByRole('tabpanel', { name: 'Webpages' })).toHaveTextContent('the webpages directory');
    });

    it('goes to the other tab by its own address', async () => {
        const { user, onNavigate } = renderPlace({ tab: 'apps', webpages: true });
        await user.click(screen.getByRole('tab', { name: 'Forms' }));
        expect(onNavigate).toHaveBeenCalledWith('forms');
        await user.click(screen.getByRole('tab', { name: 'Webpages' }));
        expect(onNavigate).toHaveBeenCalledWith('webpages');
        await user.click(screen.getByRole('tab', { name: 'Applications' }));
        expect(onNavigate).toHaveBeenCalledTimes(2);
    });

    it('switches from the keyboard too', async () => {
        const { user, onNavigate } = renderPlace({ tab: 'apps' });
        screen.getByRole('tab', { name: 'Applications' }).focus();
        await user.keyboard('{ArrowRight}');
        expect(onNavigate).toHaveBeenCalledWith('forms');
    });

    it('heads the page "Apps", once: the directories below have no title of their own', () => {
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
