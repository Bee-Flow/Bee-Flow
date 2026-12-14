import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import AppShell from '../AppShell';

function desk(role: string, onNavigate = vi.fn()) {
    const nav = {
        style: 'workspace',
        groups: [{ id: 'g', label: 'Operations', screens: ['one', 'two'] }],
        items: [
            { id: 'shortcut', label: 'New task', screenId: 'form' },
            { id: 'report', label: 'Costs', screenId: 'money' },
        ],
    };
    const definition = {
        nav,
        screens: [
            { id: 'one', name: 'Plan', description: 'Review open work' }, { id: 'two', name: 'Review', description: 'Check the résumé' },
            { id: 'money', name: 'Budget', visibleToRoles: ['finance'] },
            { id: 'form', name: 'Task form', showInNav: false },
        ],
    };
    return <AppShell definition={definition} previewRole={role} screenId="one" onNavigate={onNavigate}>
        <button type="button">In app</button>
    </AppShell>;
}

describe('workspace navigation', () => {
    it('opens the exact screen title before matches in the description', async () => {
        const user = userEvent.setup();
        const navigate = vi.fn();
        render(desk('member', navigate));
        await user.click(screen.getByRole('button', { name: 'Find a screen' }));
        await user.type(await screen.findByRole('combobox'), 'review');
        expect(screen.getAllByRole('option')).toHaveLength(2);
        await user.keyboard('{Enter}');
        expect(navigate).toHaveBeenLastCalledWith('two');
    });
    it('can fold a group, search by description and follow the active result with the keyboard', async () => {
        const user = userEvent.setup();
        const navigate = vi.fn();
        render(desk('member', navigate));
        const group = screen.getByRole('button', { name: 'Operations' });
        await user.click(group);
        expect(group).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
        await user.keyboard('{Control>}k{/Control}');
        const search = await screen.findByRole('combobox');
        await user.type(search, 'operations resume');
        expect(screen.getAllByRole('option')).toHaveLength(1);
        await user.keyboard('{Enter}');
        expect(navigate).toHaveBeenLastCalledWith('two');
        expect(screen.queryByRole('dialog')).toBeNull();
    });
    it('only searches allowed screens and shortcuts, including when the role changes', async () => {
        const user = userEvent.setup();
        const navigate = vi.fn();
        const { rerender } = render(desk('finance', navigate));
        await user.click(screen.getByRole('button', { name: 'Find a screen' }));
        expect(await screen.findByRole('option', { name: /Costs/ })).toBeVisible();
        rerender(desk('member', navigate));
        const dialog = within(screen.getByRole('dialog'));
        expect(dialog.queryByText(/Budget|Costs|Task form/)).toBeNull();
        await user.click(dialog.getByRole('option', { name: /New task/ }));
        expect(navigate).toHaveBeenLastCalledWith('form');
    });
    it('leaves host shortcuts alone when focus is outside the app', async () => {
        const user = userEvent.setup();
        render(<><input aria-label="Chat" />{desk('member')}</>);
        await user.click(screen.getByLabelText('Chat'));
        await user.keyboard('{Control>}k{/Control}');
        expect(screen.queryByRole('dialog')).toBeNull();
        await user.click(screen.getByText('In app'));
        await user.keyboard('{Meta>}k{/Meta}');
        await user.click(await screen.findByRole('combobox'));
        await user.keyboard('{ArrowDown}{Escape}');
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
