import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ChatsPage, { type ChatRow } from './ChatsPage';

const now = new Date().toISOString();
const CHATS: ChatRow[] = [
    { id: 'c1', title: 'Contract review', _source: 'direct', updated_at: now },
    { id: 'c2', title: 'Kickoff notes', _source: 'direct', project_id: 'p1', updated_at: now },
    { id: 'c3', title: 'Old question', _source: 'direct', updated_at: '2020-01-01T00:00:00Z', pinned: true },
];
const PROJECTS = [{ id: 'p1', name: 'Kantoorverhuizing' }] as never[];

function renderPage(extra: Partial<React.ComponentProps<typeof ChatsPage>> = {}) {
    const props = { chats: CHATS, agents: [], projects: PROJECTS, onOpen: vi.fn(), onDelete: vi.fn(async () => true), onPin: vi.fn(), onNewChat: vi.fn(), ...extra };
    render(<ChatsPage {...props} />);
    return props;
}

describe('the Chats place', () => {
    it('is a page with a header, not an overlay: the title and New chat', async () => {
        const props = renderPage();
        expect(screen.getByRole('heading', { level: 1, name: 'Chats' })).toBeTruthy();
        await userEvent.click(screen.getByTestId('chats-new-chat'));
        expect(props.onNewChat).toHaveBeenCalled();
    });

    it('lists every chat with where it lives, and opens one', async () => {
        const props = renderPage();
        expect(screen.getByText('Contract review')).toBeTruthy();
        expect(screen.getByText(/Kantoorverhuizing/)).toBeTruthy();
        await userEvent.click(screen.getByRole('button', { name: 'Kickoff notes' }));
        expect(props.onOpen).toHaveBeenCalledWith(CHATS[1]);
    });

    it('narrows the list with the filter field and the chips', async () => {
        renderPage();
        await userEvent.type(screen.getByLabelText('Filter chats'), 'contract');
        expect(screen.getByText('Contract review')).toBeTruthy();
        expect(screen.queryByText('Kickoff notes')).toBeNull();
        await userEvent.clear(screen.getByLabelText('Filter chats'));
        await userEvent.click(screen.getByRole('button', { name: /In projects/ }));
        expect(screen.getByText('Kickoff notes')).toBeTruthy();
        expect(screen.queryByText('Contract review')).toBeNull();
    });

    it('shows the pinned chats first, under Pinned', () => {
        renderPage();
        const pinned = screen.getByRole('region', { name: 'Pinned' });
        expect(within(pinned).getByText('Old question')).toBeTruthy();
    });

    it('says what the place is for when there are no chats yet', () => {
        renderPage({ chats: [] });
        expect(screen.getByText(/Your chats with Bee are kept here/)).toBeTruthy();
        expect(screen.queryByLabelText('Filter chats')).toBeNull();
    });
});
