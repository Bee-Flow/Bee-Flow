import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { renderWithClient } from '@/test/render';
import ChatTitleHome, { type ChatHomeActions } from './ChatTitleHome';

/**
 * The open chat's title and home chip can rename the chat and move it to a project, with the same dialogs the
 * Chats page uses (LOSS-AUDIT section3-chat-home-chip). Only the owner gets them.
 */

const PROJECTS = [{ id: 'p1', name: 'Kantoorverhuizing' }, { id: 'p2', name: 'Jaarplan' }] as ChatHomeActions['projects'];

let spy: MockInstance<typeof fetch>;
beforeEach(() => {
    spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
});
afterEach(() => { spy.mockRestore(); });

function actions(): ChatHomeActions {
    return { projects: PROJECTS, onRename: vi.fn(), onMove: vi.fn() };
}

describe('ChatTitleHome: rename and move from inside the chat', () => {
    it('renames the open chat from its menu', async () => {
        const user = userEvent.setup();
        const act = actions();
        renderWithClient(<ChatTitleHome chat={{ id: 'c1', title: 'Planning', user_id: 'u1' }} me={{ id: 'u1' }} actions={act} />);
        await user.click(screen.getByRole('button', { name: 'More for Planning' }));
        await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
        const field = screen.getByTestId('chat-rename-input');
        await user.clear(field);
        await user.type(field, 'Verhuisplanning{Enter}');
        expect(act.onRename).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }), 'Verhuisplanning');
    });

    it('moves the open chat to a project from its menu', async () => {
        const user = userEvent.setup();
        const act = actions();
        renderWithClient(<ChatTitleHome chat={{ id: 'c1', title: 'Planning', user_id: 'u1' }} me={{ id: 'u1' }} actions={act} />);
        await user.click(screen.getByRole('button', { name: 'More for Planning' }));
        await user.click(screen.getByRole('menuitem', { name: 'Move to project' }));
        await user.click(screen.getByRole('radio', { name: 'Jaarplan' }));
        await user.click(screen.getByRole('button', { name: 'Move' }));
        expect(act.onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }), PROJECTS[1]);
    });

    it('the Share dialog offers the same move', async () => {
        const user = userEvent.setup();
        const act = actions();
        renderWithClient(<ChatTitleHome chat={{ id: 'c1', title: 'Planning', user_id: 'u1', project_id: 'p1' }} me={{ id: 'u1' }} actions={act} />);
        await user.click(screen.getByRole('button', { name: 'More for Planning' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Share…' }));
        await user.click(await screen.findByRole('button', { name: 'Move to project…' }));
        expect(screen.getByRole('radio', { name: 'Kantoorverhuizing' })).toBeChecked();
        await user.click(screen.getByRole('radio', { name: 'No project (private)' }));
        await user.click(screen.getByRole('button', { name: 'Move' }));
        expect(act.onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1', project_id: 'p1' }), null);
    });

    it('someone else\'s chat offers neither', () => {
        renderWithClient(<ChatTitleHome chat={{ id: 'c1', title: 'Planning', user_id: 'u2' }} me={{ id: 'u1' }} actions={actions()} />);
        expect(screen.queryByRole('button', { name: 'More for Planning' })).toBeNull();
    });
});
