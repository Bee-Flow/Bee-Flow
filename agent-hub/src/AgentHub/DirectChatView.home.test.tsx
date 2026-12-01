import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { directChatViewProps, renderDirectChatView } from '../test/directChatViewKit';

/**
 * An open chat says what it is called and where it lives (redesign 5.2): its
 * title and the home chip, which opens the one Share dialog. A chat shared
 * into a project names the project and its members; a chat that is only filed
 * under one is still private. A new chat and an incognito chat have neither.
 * Rendered whole; the network is a spy on fetch.
 */

const MESSAGES = [
    { id: 'm1', role: 'user', content: 'Hello' },
    { id: 'm2', role: 'assistant', content: 'Hi.' },
];

const PROJECT_READS: Record<string, unknown> = {
    '/api/projects/p1': { id: 'p1', name: 'Kantoorverhuizing' },
    '/api/projects/p1/members': {
        ownerId: 'u1', members: [{ id: 's1', sharedWithType: 'user', sharedWithId: 'u2', permission: 'editor' }],
        people: { u1: { name: 'Lid Testkantoor' }, u2: { name: 'Ilse Verbeek' } }, groups: {},
    },
};

let spy: MockInstance<typeof fetch>;
beforeEach(() => {
    // The project's reads answer; every other read gets the kit's bare answer ("nothing there").
    const bare: Pick<Response, 'ok' | 'status' | 'json' | 'text'> = { ok: true, status: 200, json: async () => ({}), text: async () => '' };
    spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const body = PROJECT_READS[new URL(String(input instanceof Request ? input.url : input), 'http://x').pathname];
        return body ? new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }) : bare as Response;
    });
});
afterEach(() => { spy.mockRestore(); });

describe('DirectChatView: the title and home of an open chat', () => {
    it('a private chat shows its title without a "Private" chip, and Share in its ⋯ menu opens the Share dialog', async () => {
        const user = userEvent.setup();
        renderDirectChatView(directChatViewProps(MESSAGES, { id: 'c1', title: 'Samenvatting verhuisplanning', user_id: 'u1' }));
        expect(screen.getByRole('heading', { level: 1, name: 'Samenvatting verhuisplanning' })).toBeInTheDocument();
        expect(screen.queryByTestId('home-chip')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'More for Samenvatting verhuisplanning' }));
        await user.click(await screen.findByRole('menuitem', { name: 'Share…' }));
        const share = await screen.findByRole('dialog', { name: 'Share Samenvatting verhuisplanning' });
        expect(share).toHaveTextContent('Only you can open this.');
    });

    it('a chat shared into a project names the project and its members; the list row wins over what was loaded', async () => {
        renderDirectChatView({
            ...directChatViewProps(MESSAGES, { id: 'c1', title: 'Old name', user_id: 'u1' }),
            currentDirectConversationRow: { id: 'c1', title: 'Planning', project_id: 'p1', shared_scope: 'project' },
        });
        expect(screen.getByRole('heading', { level: 1, name: 'Planning' })).toBeInTheDocument();
        await waitFor(() => expect(screen.getByTestId('home-chip')).toHaveTextContent('Kantoorverhuizing · 2 members'));
    });

    it('a chat that is only filed under a project is still private: no chip', () => {
        renderDirectChatView(directChatViewProps(MESSAGES, { id: 'c1', title: 'Notes', user_id: 'u1', project_id: 'p1', shared_scope: 'private' }));
        expect(screen.queryByTestId('home-chip')).toBeNull();
    });

    it('the project pill can be left before the first message, not after: the chat is filed there already', () => {
        const project = { id: 'p1', name: 'Kantoorverhuizing' };
        const fresh = renderDirectChatView({ ...directChatViewProps([], { id: null }), activeProject: project });
        expect(screen.getByRole('button', { name: 'Stop chatting in project Kantoorverhuizing' })).toBeInTheDocument();
        fresh.unmount();
        renderDirectChatView({ ...directChatViewProps(MESSAGES, { id: 'c1', title: 'Notes', user_id: 'u1', project_id: 'p1' }), activeProject: project });
        expect(screen.getByRole('button', { name: 'Open project Kantoorverhuizing' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Stop chatting in project Kantoorverhuizing' })).toBeNull();
    });

    it('a new chat and an incognito chat have no title or chip', () => {
        const fresh = renderDirectChatView(directChatViewProps([], { id: null }));
        expect(screen.queryByTestId('chat-title-home')).toBeNull();
        fresh.unmount();
        renderDirectChatView({ ...directChatViewProps(MESSAGES, { id: 'c1', title: 'Secret' }), incognito: true });
        expect(screen.queryByTestId('chat-title-home')).toBeNull();
    });
    it('a saved chat that opens without messages says so, with its title, instead of looking like a new chat (GUI review R3)', () => {
        renderDirectChatView(directChatViewProps([], { id: 'c9', title: 'Hello', user_id: 'u1' }));
        expect(screen.getByTestId('direct-chat-no-messages')).toBeInTheDocument();
        expect(screen.getByTestId('chat-title-home')).toBeInTheDocument();
    });

    it('a brand-new chat (nothing saved yet) shows neither the notice nor a title', () => {
        renderDirectChatView(directChatViewProps([], null));
        expect(screen.queryByTestId('direct-chat-no-messages')).toBeNull();
        expect(screen.queryByTestId('chat-title-home')).toBeNull();
    });
});
