import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import AppPoliciesCard from './AppPoliciesCard';

function setup(overrides: Partial<ComponentProps<typeof AppPoliciesCard>> = {}) {
    const user = userEvent.setup();
    const onSet = vi.fn();
    render(<AppPoliciesCard
        apps={[
            { id: 'agent-search', label: 'Web Search', classes: ['external'] },
            { id: 'fireflies', label: 'Fireflies.ai', classes: ['external'] },
        ]}
        failed={false} retry={vi.fn()} policies={{ external: { blockCategories: ['Email'] } }}
        legacyWebBlock={['Person']} kinds={[{ id: 'Email', label: 'Email' }, { id: 'Person', label: 'Name' }]}
        readOnly={false} canBlockExternal onSet={onSet} t={(_key, fallback) => String(fallback)}
        {...overrides}
    />);
    return { user, onSet };
}

it('shows a real app icon and narrows the destinations as you type', async () => {
    const { user } = setup();
    const fireflies = screen.getByText('Fireflies.ai').closest('summary');
    expect(fireflies?.querySelector('[aria-hidden] svg')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Find an app' }), 'web');
    expect(screen.queryByText('Fireflies.ai')).toBeNull();
    expect(screen.getByText('Web search')).toBeVisible();
});

it('starts a new search rule with its inherited categories and can turn just that scan off', async () => {
    const { user, onSet } = setup();
    await user.click(screen.getByText('Web search'));
    const mode = within(screen.getByText('Web search').closest('details')!).getByRole('combobox', { name: 'Privacy Shield rule' });
    await user.selectOptions(mode, 'off');
    expect(onSet).toHaveBeenLastCalledWith('external', 'agent-search', { scanEnabled: false, blockCategories: ['Email', 'Person'] });
});

it('changes only the selected app and lets an admin reset to the organisation rules', async () => {
    const { user, onSet } = setup({ policies: { external: {
        blockCategories: ['Email'],
        appPolicies: { fireflies: { scanEnabled: true, blockCategories: ['Email'] } },
    } } });
    await user.click(screen.getByText('Fireflies.ai'));
    await user.click(screen.getByRole('checkbox', { name: 'Name' }));
    expect(onSet).toHaveBeenLastCalledWith('external', 'fireflies', { scanEnabled: true, blockCategories: ['Email', 'Person'] });
    await user.selectOptions(within(screen.getByText('Fireflies.ai').closest('details')!).getByRole('combobox', { name: 'Privacy Shield rule' }), 'default');
    expect(onSet).toHaveBeenLastCalledWith('external', 'fireflies', null);
});
