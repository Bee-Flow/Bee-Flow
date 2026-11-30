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
    it('heads the page with its section, once, and has no tabs: the Apps side of the sidebar lists the sections', () => {
        renderPlace({ tab: 'forms', webpages: true });
        expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Forms']);
        expect(screen.queryByRole('tablist')).toBeNull();
        expect(screen.getByTestId('toolbox-place')).toHaveTextContent('the forms directory');
    });

    it('calls the applications "Applications"', () => {
        renderPlace({ tab: 'apps' });
        expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Applications']);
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
