import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import AdminScope from './AdminScope';
import { scopeBarView, type ScopeBarInput } from './scopeBarView';
import type { AdminOrgChoice } from './useAdminOrg';

const ORGS = [{ id: 'org-a', name: 'Org A' }, { id: 'org-b', name: 'Org B' }];

function choiceOf(over: Partial<AdminOrgChoice> = {}): AdminOrgChoice {
    return {
        isPlatformAdmin: true, orgId: null, orgName: null, organizations: ORGS, organizationsLoaded: true, pending: false,
        homeOrganization: { id: 'org-a', name: 'Org A' }, setOrgId: vi.fn(), ...over,
    };
}

const bar = () => screen.getByTestId('admin-scope');

/** Render the scope for one section kind and viewer, as the dashboard does. */
function renderBar(input: Partial<ScopeBarInput>, choice = choiceOf()) {
    const view = scopeBarView({ scope: 'mixed', isPlatformAdmin: choice.isPlatformAdmin, fixed: null, homeOrgName: choice.homeOrganization?.name ?? null, ...input });
    return render(<AdminScope view={view} choice={choice} />);
}

describe('scope: whole-server sections', () => {
    it.each([true, false])('says "Whole server" on the warning tone, and in its tooltip what a change does there (platform admin: %s)', (isPlatformAdmin) => {
        renderBar({ scope: 'instance', isPlatformAdmin }, choiceOf({ isPlatformAdmin }));
        expect(bar()).toHaveAttribute('data-kind', 'server');
        expect(bar()).toHaveTextContent('Whole server');
        expect(bar()).toHaveAttribute('title', 'Changes here apply to every organisation on this server');
        expect(bar()).toHaveTextContent('Changes here apply to every organisation on this server');
        expect(bar().className).toContain('--ui-warning-soft');
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    });
});

describe('scope: personal sections', () => {
    it.each([true, false])('says it is only for the viewer, as a quiet chip (platform admin: %s)', (isPlatformAdmin) => {
        renderBar({ scope: 'user', isPlatformAdmin }, choiceOf({ isPlatformAdmin }));
        expect(bar()).toHaveAttribute('data-kind', 'personal');
        expect(bar()).toHaveTextContent('Only for you');
        expect(bar().className).toContain('--ui-bg-subtle');
    });
});

describe('scope: organisation sections', () => {
    it('gives a platform admin the compact picker, "All organisations" first, then every organisation by name', () => {
        renderBar({ scope: 'org' });
        const picker = screen.getByRole('combobox', { name: 'Organisation' });
        expect(picker).toHaveAttribute('data-testid', 'admin-org-picker');
        expect(bar()).toHaveAttribute('data-kind', 'picker');
        expect([...picker.querySelectorAll('option')].map(o => o.textContent)).toEqual(['All organisations', 'Org A', 'Org B']);
        expect(picker).toHaveValue('');
        expect(bar()).toHaveTextContent('Showing every organisation on this server');
    });

    it('names the chosen organisation for a screen reader', () => {
        renderBar({ scope: 'mixed' }, choiceOf({ orgId: 'org-b', orgName: 'Org B' }));
        expect(screen.getByRole('combobox', { name: 'Organisation' })).toHaveValue('org-b');
        expect(bar()).toHaveTextContent('Showing Org B only');
    });

    it('hands a choice to the dashboard, and "All organisations" as null', async () => {
        const user = userEvent.setup();
        const setOrgId = vi.fn();
        renderBar({ scope: 'mixed' }, choiceOf({ setOrgId }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Organisation' }), 'Org B');
        expect(setOrgId).toHaveBeenLastCalledWith('org-b');
        await user.selectOptions(screen.getByRole('combobox', { name: 'Organisation' }), 'All organisations');
        expect(setOrgId).toHaveBeenLastCalledWith(null);
    });

    it('gives an organisation admin the name of their organisation and no picker', () => {
        renderBar({ scope: 'mixed', isPlatformAdmin: false }, choiceOf({ isPlatformAdmin: false, organizations: [], homeOrganization: { id: 'org-a', name: 'Org A' } }));
        expect(bar()).toHaveAttribute('data-kind', 'org');
        expect(bar()).toHaveTextContent('Organisation: Org A');
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    });

    it('falls back to "Your organisation" only when the name is missing', () => {
        renderBar({ scope: 'org', isPlatformAdmin: false, homeOrgName: null }, choiceOf({ isPlatformAdmin: false, homeOrganization: null }));
        expect(bar()).toHaveTextContent('Your organisation');
    });
});

describe('scope: sections that do not follow the picker', () => {
    it('Compliance: the own organisation by name, and for a platform admin why there is no picker', () => {
        const { unmount } = renderBar({ scope: 'org', fixed: 'home' });
        expect(bar()).toHaveTextContent('Organisation: Org A');
        expect(bar()).toHaveAttribute('title', 'Compliance shows your own organisation');
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
        unmount();
        renderBar({ scope: 'org', fixed: 'home', isPlatformAdmin: false }, choiceOf({ isPlatformAdmin: false }));
        expect(bar()).toHaveTextContent('Organisation: Org A');
        expect(bar()).not.toHaveAttribute('title');
    });

    it('a list of every organisation says so instead of offering a choice', () => {
        renderBar({ scope: 'mixed', fixed: 'all' });
        expect(bar()).toHaveAttribute('data-kind', 'all-orgs');
        expect(bar()).toHaveTextContent('All organisations');
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    });
});

describe('scope: what each case covers', () => {
    const look = () => ({ reach: bar().getAttribute('data-reach'), icon: bar().querySelector('svg[data-icon]')?.getAttribute('data-icon') ?? null });

    it.each([
        ['a list of every organisation', { scope: 'mixed' as const, fixed: 'all' as const }, choiceOf(), 'all-orgs'],
        ["an organisation admin's organisation", { scope: 'mixed' as const, isPlatformAdmin: false }, choiceOf({ isPlatformAdmin: false }), 'one-org'],
        ['the whole server', { scope: 'instance' as const }, choiceOf(), 'server'],
        ['the own account', { scope: 'user' as const }, choiceOf(), 'personal'],
    ])('%s: its own icon', (_name, input, choice, reach) => {
        renderBar(input, choice);
        expect(look()).toEqual({ reach, icon: reach });
    });

    it('the picker says whether it covers every organisation or one', () => {
        const view = scopeBarView({ scope: 'mixed', isPlatformAdmin: true, fixed: null, homeOrgName: null });
        const { rerender } = render(<AdminScope view={view} choice={choiceOf()} />);
        expect(bar()).toHaveAttribute('data-reach', 'all-orgs');
        rerender(<AdminScope view={view} choice={choiceOf({ orgId: 'org-b', orgName: 'Org B' })} />);
        expect(bar()).toHaveAttribute('data-reach', 'one-org');
    });
});
