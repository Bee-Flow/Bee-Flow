import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import StartPageChoice from './StartPageChoice';

// Settings → Appearance: "Open Bee Flow on". A choice saves at once; the
// agent list appears only for "A specific agent".
describe('StartPageChoice', () => {
    const agents = [{ id: 'a1', name: 'Offerte-assistent' }];

    it('offers Where I left off, New chat and A specific agent, and saves a choice at once', async () => {
        const onModeChange = vi.fn();
        render(<StartPageChoice mode="last-used" onModeChange={onModeChange} agentId="" onAgentChange={vi.fn()} agents={agents} />);
        expect(screen.getByRole('radio', { name: 'Where I left off' })).toBeChecked();
        expect(screen.queryByLabelText('Agent to open')).toBeNull();
        await userEvent.setup().click(screen.getByRole('radio', { name: 'New chat' }));
        expect(onModeChange).toHaveBeenCalledWith('direct-chat');
    });

    it('lets a member pick the agent for "A specific agent"', async () => {
        const onAgentChange = vi.fn();
        render(<StartPageChoice mode="specific" onModeChange={vi.fn()} agentId="" onAgentChange={onAgentChange} agents={agents} />);
        await userEvent.setup().selectOptions(screen.getByLabelText('Agent to open'), 'a1');
        expect(onAgentChange).toHaveBeenCalledWith('a1');
    });
});
