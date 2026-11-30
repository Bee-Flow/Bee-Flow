/**
 * The Agents overlay offers the agent editor to whoever the hub passes `onEditAgent`
 * to (HubMainContent: either agent right), and to nobody else. It used to ask a second,
 * different question (an admin permission), so a member allowed to build agents
 * never saw the button.
 */
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AgentMarketplace from './AgentMarketplace';

const member = { id: 'u1', permissions: ['create_agents'], orgRole: 'member' };

function renderStore(onEditAgent?: () => void) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
        <QueryClientProvider client={client}>
            <AgentMarketplace agents={[]} favorites={[]} onToggleFavorite={vi.fn()} onSelect={vi.fn()} onClose={vi.fn()} user={member} onEditAgent={onEditAgent} />
        </QueryClientProvider>,
    );
}

afterEach(cleanup);

describe('AgentMarketplace — the agent editor button', () => {
    it('shows for a member the hub lets edit agents', () => {
        renderStore(vi.fn());
        expect(screen.getByTestId('marketplace-agent-editor')).toBeInTheDocument();
    });

    it('stays away without onEditAgent', () => {
        renderStore(undefined);
        expect(screen.queryByTestId('marketplace-agent-editor')).toBeNull();
    });
});

describe('AgentMarketplace on the Agents page (no close X)', () => {
    const AGENTS = [
        { id: 'a1', name: 'Mine', owner_id: 'u1' },
        { id: 'a2', name: 'Theirs', owner_id: 'u9' },
        { id: 'sys', name: 'System', owner_id: 'system' },
    ];
    const renderPage = (agents = AGENTS) => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        return render(
            <QueryClientProvider client={client}>
                <AgentMarketplace agents={agents} favorites={[]} onToggleFavorite={vi.fn()} onSelect={vi.fn()} user={member} />
            </QueryClientProvider>,
        );
    };

    it('says how many agents it shows, under the filter (LOSS-AUDIT 2.20)', () => {
        renderPage();
        expect(screen.getByTestId('marketplace-count')).toBeInTheDocument();
    });

    it('lists the agents this person made under "Made by me" (LOSS-AUDIT 2.19)', async () => {
        const { default: userEvent } = await import('@testing-library/user-event');
        renderPage();
        await userEvent.click(screen.getByTestId('marketplace-category-mine'));
        expect(screen.getByText('Mine')).toBeInTheDocument();
        expect(screen.queryByText('Theirs')).toBeNull();
    });

    it('has no "Made by me" for someone who made no agent', () => {
        renderPage([AGENTS[1]]);
        expect(screen.queryByTestId('marketplace-category-mine')).toBeNull();
    });
});
