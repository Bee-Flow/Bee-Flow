import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { withQueryClient } from '@/test/queryWrapper';
import AgentMarketplace from './AgentMarketplace';

// The Agents overlay as a member meets it: the favourite heart is always
// there and says what it does, the agent editor is offered exactly when the
// hub hands over an editor (manage_agents), and the filters are words a
// member reads, not developer keywords.

const AGENTS = [
    { id: 'ag1', name: 'Contracts', description: 'Reviews contracts' },
    { id: 'ag2', name: 'Tax', description: '' },
];
type Props = ComponentProps<typeof AgentMarketplace>;
const renderStore = (props: Partial<Props> = {}) => render(withQueryClient(
    <AgentMarketplace agents={AGENTS} favorites={['ag1']} onToggleFavorite={vi.fn()} onSelect={vi.fn()} onClose={vi.fn()} {...props} />,
));

describe('AgentMarketplace', () => {
    it('shows the heart on every card, labelled, and toggles it', async () => {
        const user = userEvent.setup();
        const onToggleFavorite = vi.fn();
        renderStore({ onToggleFavorite });
        const remove = screen.getByRole('button', { name: 'Remove from favourite agents' });
        const add = screen.getByRole('button', { name: 'Add to favourite agents' });
        expect(remove.className).not.toMatch(/opacity-0/);
        expect(add.className).not.toMatch(/opacity-0/);
        expect(add).toHaveAttribute('aria-pressed', 'false');
        await user.click(add);
        expect(onToggleFavorite).toHaveBeenCalledWith('ag2');
    });

    it('offers the agent editor to someone the hub hands an editor, without an admin role', () => {
        renderStore({ onEditAgent: vi.fn(), user: { id: 'u1', permissions: ['manage_agents'] } });
        expect(screen.getByTestId('marketplace-agent-editor')).toBeTruthy();
    });

    it('offers no agent editor without one, even to an admin', () => {
        renderStore({ user: { id: 'u1', isAdmin: true, permissions: ['all'] } });
        expect(screen.queryByTestId('marketplace-agent-editor')).toBeNull();
    });

    it('without agents explains what an agent is, hides the filters and offers New agent only to a builder', async () => {
        const onEditAgent = vi.fn();
        const { unmount } = renderStore({ agents: [], onEditAgent });
        expect(screen.getByTestId('marketplace-no-agents')).toHaveTextContent('An agent is a ready-made helper');
        expect(screen.queryByTestId('marketplace-category-popular')).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'New agent' }));
        expect(onEditAgent).toHaveBeenCalledOnce();
        unmount();
        renderStore({ agents: [] });
        expect(screen.queryByRole('button', { name: 'New agent' })).toBeNull();
        expect(screen.getByText('Your organisation has not shared any agents with you yet.')).toBeInTheDocument();
        expect(screen.getByText(/Ask your administrator/)).toBeInTheDocument();
    });

    it('has no developer keyword chips, and translated sort labels', async () => {
        renderStore();
        // Sorting is in the toolbar itself: no "Advanced" fold that held it alone.
        expect(screen.queryByText('Advanced')).toBeNull();
        expect(screen.queryByText('Coding')).toBeNull();
        expect(screen.queryByText('Data & APIs')).toBeNull();
        expect(screen.getByRole('option', { name: 'Recommended' })).toBeTruthy();
        expect(screen.getByLabelText('Sort')).toBeTruthy();
    });

    it('opens a short list on everything, in one toolbar row with the count and the sort', () => {
        renderStore();
        const bar = screen.getByTestId('store-toolbar');
        expect(bar).toContainElement(screen.getByTestId('marketplace-search'));
        expect(screen.getByTestId('marketplace-category-all')).toHaveAttribute('aria-selected', 'true');
        expect(bar).toContainElement(screen.getByTestId('marketplace-count'));
        expect(bar).toContainElement(screen.getByLabelText('Sort'));
    });
});
