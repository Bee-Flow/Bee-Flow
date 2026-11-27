import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChatsPage, { type ChatRow } from './ChatsPage';

/**
 * The Chats place does for every chat what the sidebar row does for the eight
 * newest (LOSS-AUDIT 2.2): rename, labels, move to and share with a project.
 * And it lists one agent's chats (2.4, the "per agent" history it replaces),
 * from its select or from /app/chats?agent=<id>.
 */
const now = new Date().toISOString();
const CHATS: ChatRow[] = [
    { id: 'c1', title: 'Contract review', _source: 'direct', updated_at: now, labels_json: '["l1"]' },
    { id: 'c2', title: 'Kickoff notes', _source: 'agent', agent_id: 'a1', project_id: 'p1', updated_at: now },
    { id: 'c3', title: 'Tax question', _source: 'agent', agent_id: 'a2', agent_name: 'Tax helper', updated_at: now },
];
const PROJECTS = [{ id: 'p1', name: 'Kantoorverhuizing' }, { id: 'p2', name: 'Jaarplan' }] as never[];
const AGENTS = [{ id: 'a1', name: 'Legal reviewer' }];
const LABELS = [{ id: 'l1', name: 'Urgent', color: '#ef4444' }, { id: 'l2', name: 'Later', color: '#3b82f6' }];

function renderPage() {
    const rowHandlers = {
        conversationLabels: LABELS, projects: PROJECTS,
        onRenameConversation: vi.fn(), onLabelConversation: vi.fn(), onCreateLabel: vi.fn(),
        onDeleteLabel: vi.fn(), onEditLabel: vi.fn(), onMoveToProject: vi.fn(), onShareToProject: vi.fn(),
    };
    const props = { chats: CHATS, agents: AGENTS, projects: PROJECTS, onOpen: vi.fn(), onDelete: vi.fn(async () => true), onPin: vi.fn(), onNewChat: vi.fn(), rowHandlers };
    render(<ChatsPage {...props} />);
    return rowHandlers;
}

const openMenu = (title: string) => userEvent.click(screen.getByRole('button', { name: `More for ${title}` }));

describe('a chat\'s menu on the Chats place', () => {
    afterEach(() => { window.history.replaceState(null, '', '/'); });

    it('renames any chat', async () => {
        const h = renderPage();
        await openMenu('Tax question');
        await userEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
        const input = screen.getByTestId('chat-rename-input');
        await userEvent.clear(input);
        await userEvent.type(input, 'Tax 2026{Enter}');
        expect(h.onRenameConversation).toHaveBeenCalledWith(CHATS[2], 'Tax 2026');
    });

    it('shows the labels on the row and toggles one from the menu', async () => {
        const h = renderPage();
        expect(screen.getByText('Urgent')).toBeTruthy();
        await openMenu('Contract review');
        await userEvent.click(screen.getByRole('menuitem', { name: 'Labels' }));
        const dialog = screen.getByRole('dialog');
        expect(within(dialog).getByRole('checkbox', { name: 'Urgent' })).toBeChecked();
        await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Later' }));
        expect(h.onLabelConversation).toHaveBeenCalledWith(CHATS[0], 'l2');
    });

    it('moves a chat into a project, and shares one that is filed in a project', async () => {
        const h = renderPage();
        await openMenu('Contract review');
        expect(screen.queryByRole('menuitem', { name: /Share/ })).toBeNull();
        await userEvent.click(screen.getByRole('menuitem', { name: 'Move to project' }));
        await userEvent.click(screen.getByRole('radio', { name: 'Jaarplan' }));
        await userEvent.click(screen.getByRole('button', { name: 'Move' }));
        expect(h.onMoveToProject).toHaveBeenCalledWith(CHATS[0], PROJECTS[1]);
        await openMenu('Kickoff notes');
        await userEvent.click(screen.getByRole('menuitem', { name: /Share/ }));
        expect(h.onShareToProject).toHaveBeenCalledWith(CHATS[1]);
    });
});

describe('the agent filter', () => {
    afterEach(() => { window.history.replaceState(null, '', '/'); });

    it('lists the chats with one agent, and keeps the choice in the address', async () => {
        renderPage();
        const select = screen.getByLabelText('Agent');
        expect(within(select).getAllByRole('option').map(o => o.textContent)).toEqual(['All agents', 'Bee', 'Legal reviewer', 'Tax helper']);
        await userEvent.selectOptions(select, 'a2');
        expect(screen.getByText('Tax question')).toBeTruthy();
        expect(screen.queryByText('Contract review')).toBeNull();
        expect(window.location.search).toBe('?agent=a2');
        await userEvent.selectOptions(select, 'bee');
        expect(screen.getByText('Contract review')).toBeTruthy();
        expect(screen.queryByText('Tax question')).toBeNull();
    });

    it('opens on one agent from /app/chats?agent=<id>', () => {
        window.history.replaceState(null, '', '/app/chats?agent=a1');
        renderPage();
        expect(screen.getByText('Kickoff notes')).toBeTruthy();
        expect(screen.queryByText('Contract review')).toBeNull();
    });

    it('matches the filter text against the agent\'s name too', async () => {
        renderPage();
        await userEvent.type(screen.getByLabelText('Filter chats'), 'legal');
        expect(screen.getByText('Kickoff notes')).toBeTruthy();
        expect(screen.queryByText('Tax question')).toBeNull();
    });
});
