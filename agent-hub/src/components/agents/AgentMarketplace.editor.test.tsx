/**
 * The Agents overlay offers the agent editor to whoever the hub passes `onEditAgent`
 * to (HubMainContent: either agent right), and to nobody else. It used to ask a second,
 * different question (an admin permission), so a member allowed to build agents
 * never saw the button.
 */
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationMock'));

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
