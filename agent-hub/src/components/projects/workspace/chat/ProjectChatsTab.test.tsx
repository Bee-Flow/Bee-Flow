import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Project, ProjectRole } from '@/api/queries/projects';
import ProjectChatsTab from './ProjectChatsTab';
import {
    emit, installServer, MEMBERS, message, PROJECT, renderLive, reply, teamChat, type StreamHolder, type TestServer,
} from './teamChatTestKit';

const { fetchMock, stream } = vi.hoisted(() => ({ fetchMock: vi.fn(), stream: { onEvent: null } as StreamHolder }));
vi.mock('@/utils/helpers', () => ({ API_BASE: '', authFetch: fetchMock }));
vi.mock('@/hooks/useProjectStream', () => ({
    default: (opts: { onEvent: StreamHolder['onEvent'] }) => { stream.onEvent = opts.onEvent; },
}));
vi.mock('@/components/renderers/MarkdownRenderer', () => ({
    default: ({ content }: { content: string }) => <div data-testid="markdown">{content}</div>,
}));

const BASE = '/api/projects/p1';
const recent = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
let server: TestServer;

beforeEach(() => {
    fetchMock.mockReset();
    stream.onEvent = null;
    server = installServer(fetchMock)
        .on('GET', `${BASE}/members`, MEMBERS)
        .on('GET', `${BASE}/chats`, ({ query }) => (query.archived === '1'
            ? { chats: [teamChat({ id: 'c9', title: 'Old plans', archived: true })], role: 'editor' }
            : {
                chats: [
                    teamChat({ id: 'c1', title: 'Kick-off', unread: 2, lastMessageAt: recent(1), lastMessage: { authorKind: 'user', authorUserId: 'u-ada', excerpt: 'See you at 10' } }),
                    teamChat({ id: 'c2', title: 'Design review', aiMode: 'always', lastMessageAt: recent(300) }),
                ],
                role: 'editor',
            }))
        .on('GET', `${BASE}/threads`, {
            threads: [
                { id: 't1', type: 'direct', ownerId: 'u-ada', title: 'Pricing research', updatedAt: recent(5) },
                { id: 't2', type: 'agent', agentId: 'a1', ownerId: 'u-me', title: 'My shared agent chat', updatedAt: recent(10) },
            ],
        })
        .on('GET', `${BASE}/my-chats`, {
            chats: [
                { id: 't2', type: 'agent', agentId: 'a1', title: 'My shared agent chat', shared: true, updatedAt: recent(10) },
                { id: 'd1', type: 'direct', title: 'Private draft', shared: false, updatedAt: recent(20) },
            ],
        })
        .on('POST', `${BASE}/threads`, { shared: true })
        .on('DELETE', `${BASE}/threads/t2`, { shared: false })
        .on('POST', `${BASE}/presence`, { ok: true })
        .on('GET', '/agents', [{ id: 'a1', name: 'Pricing coach' }]);
});

function renderTab({ role = 'editor', sub = null }: { role?: ProjectRole; sub?: string | null } = {}) {
    const props = {
        onOpenSub: vi.fn(), onOpenThread: vi.fn(), onStartChat: vi.fn(), onNavigate: vi.fn(),
    };
    const view = renderLive(
        <ProjectChatsTab projectId="p1" project={PROJECT as Project} role={role} currentUser={{ id: 'u-me', name: 'Tom Me' }}
            sub={sub} {...props} />,
    );
    return { ...view, ...props };
}

it('says on every row which of the two kinds it is: a team chat, or private with Bee', async () => {
    renderTab();
    await screen.findByText('Kick-off');
    await screen.findByText('Private draft');
    const kinds = screen.getAllByTestId('chat-row-kind').map(el => el.textContent);
    expect(kinds).toHaveLength(5);
    for (const kind of kinds) expect(kind).toMatch(/^(Team chat · 4 people|Private with Bee)$/);
    // The project's team chats, and the chats members made team chats, are team chats; my own unshared one is private.
    expect(within(screen.getByTestId('chat-row-c1').closest('li') as HTMLElement).getByTestId('chat-row-kind')).toHaveTextContent('Team chat · 4 people');
    expect(within(screen.getByTestId('chat-row-t1').closest('li') as HTMLElement).getByTestId('chat-row-kind')).toHaveTextContent('Team chat · 4 people');
    expect(within(screen.getByTestId('chat-row-d1').closest('li') as HTMLElement).getByTestId('chat-row-kind')).toHaveTextContent('Private with Bee');
    // A chat of mine that I shared appears once.
    expect(screen.getAllByText('My shared agent chat')).toHaveLength(1);
    // The last message and the unread count of a team chat; no "AI on mention" chip anywhere.
    expect(screen.getByTestId('chat-row-c1')).toHaveTextContent('Ada Lovelace: See you at 10');
    expect(within(screen.getByTestId('chat-row-c1')).getByTestId('chat-row-unread')).toHaveTextContent('2');
    expect(screen.queryByText(/AI on mention|answers every message/)).not.toBeInTheDocument();
});

it('offers exactly the two kinds plus moving an existing chat under New chat', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByText('Kick-off');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['With the team', 'Just me and Bee', 'Move an existing chat here']);
});

it('"With the team" makes a team chat and opens it', async () => {
    server.on('POST', `${BASE}/chats`, { chat: teamChat({ id: 'c7', title: '' }), message: null, ai: null });
    const user = userEvent.setup();
    const props = renderTab();
    await screen.findByText('Kick-off');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    await user.click(screen.getByRole('menuitem', { name: 'With the team' }));
    await waitFor(() => expect(props.onOpenSub).toHaveBeenCalledWith('c7'));
});

it('"Just me and Bee" starts a private chat with the project as its context, from the first question', async () => {
    const user = userEvent.setup();
    const props = renderTab();
    props.onStartChat.mockReturnValue(true);
    await screen.findByText('Kick-off');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    await user.click(screen.getByRole('menuitem', { name: 'Just me and Bee' }));
    const dialog = await screen.findByRole('dialog', { name: 'Just me and Bee' });
    expect(dialog).toHaveTextContent('Only you can see this chat. Reopen it under Chats → Private in Launch plan.');
    await user.type(within(dialog).getByTestId('new-private-chat-message'), 'Compare the three quotes');
    await user.click(within(dialog).getByRole('button', { name: 'Start chat' }));
    expect(props.onStartChat).toHaveBeenCalledWith(expect.objectContaining({ message: 'Compare the three quotes', share: false }));
});

it('"Move an existing chat here" lists my private chats that are in no project, and moves the one picked', async () => {
    server.on('GET', '/ai/direct/conversations', [
        { id: 'x1', title: 'Quote comparison', project_id: null },
        { id: 'x2', title: 'Already filed', project_id: 'p9' },
    ]);
    server.on('PUT', `${BASE}/conversations`, { ok: true });
    const user = userEvent.setup();
    renderTab();
    await screen.findByText('Kick-off');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    await user.click(screen.getByRole('menuitem', { name: 'Move an existing chat here' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move an existing chat here' });
    expect(dialog).toHaveTextContent('stays private with Bee');
    await user.click(await within(dialog).findByRole('radio', { name: 'Quote comparison' }));
    expect(within(dialog).queryByRole('radio', { name: 'Already filed' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Move here' }));
    await waitFor(() => expect(server.called('PUT', `${BASE}/conversations`)[0]?.body).toEqual({ assign: [{ id: 'x1', type: 'direct' }] }));
});

it('filters by the same two words, by unread, and by what was typed', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByText('Kick-off');
    await screen.findByText('Private draft');
    await user.click(screen.getByRole('button', { name: 'Private' }));
    expect(screen.getByText('Private draft')).toBeInTheDocument();
    expect(screen.queryByText('Kick-off')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Team' }));
    expect(screen.getByText('Kick-off')).toBeInTheDocument();
    expect(screen.getByText('Pricing research')).toBeInTheDocument();
    expect(screen.queryByText('Private draft')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unread' }));
    expect(screen.getByText('Kick-off')).toBeInTheDocument();
    expect(screen.queryByText('Design review')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.type(screen.getByRole('searchbox', { name: 'Filter chats' }), 'see you');
    expect(screen.getByText('Kick-off')).toBeInTheDocument();
    expect(screen.queryByText('Design review')).not.toBeInTheDocument();
});

it('shows the archived team chats as one of the filters, and says so when they cannot be loaded', async () => {
    const user = userEvent.setup();
    renderTab();
    await screen.findByText('Kick-off');
    expect(screen.queryByText('Old plans')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Archived' }));
    expect(await screen.findByText('Old plans')).toBeInTheDocument();
    expect(screen.queryByText('Kick-off')).not.toBeInTheDocument();
});

it('archived team chats that fail to load say so and can be retried, never "none"', async () => {
    server.on('GET', `${BASE}/chats`, ({ query }) => (query.archived === '1' ? reply(500, { error: 'boom' }) : { chats: [], role: 'editor' }));
    const user = userEvent.setup();
    renderTab();
    await user.click(await screen.findByRole('button', { name: 'Archived' }));
    expect(await screen.findByTestId('chats-error-archived')).toHaveTextContent('Could not load the archived team chats.');
    expect(screen.queryByText('No archived team chats.')).not.toBeInTheDocument();
});

it('makes a chat of mine a team chat after saying who will read it, and private again after saying who will not', async () => {
    const user = userEvent.setup();
    renderTab();
    const mine = (await screen.findByTestId('chat-row-d1')).closest('li') as HTMLElement;
    await user.click(within(mine).getByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: 'Make team chat' }));
    expect(await screen.findByText(/Every member of Launch plan can then read the whole chat/)).toBeInTheDocument();
    await user.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(server.called('POST', `${BASE}/threads`)[0]?.body).toMatchObject({ conversationId: 'd1', type: 'direct' }));

    const shared = screen.getByTestId('chat-row-t2').closest('li') as HTMLElement;
    await user.click(within(shared).getByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: 'Make private' }));
    expect(await screen.findByText(/Members will no longer see this chat/)).toBeInTheDocument();
    await user.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(server.called('DELETE', `${BASE}/threads/t2`)).toHaveLength(1));
});

it('cancelling the question changes nothing', async () => {
    const user = userEvent.setup();
    renderTab();
    const mine = (await screen.findByTestId('chat-row-d1')).closest('li') as HTMLElement;
    await user.click(within(mine).getByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: 'Make team chat' }));
    await user.click(await screen.findByTestId('confirm-dialog-cancel'));
    expect(server.called('POST', `${BASE}/threads`)).toHaveLength(0);
});

async function openMenu(user: ReturnType<typeof userEvent.setup>, id: string) {
    const li = (await screen.findByTestId(`chat-row-${id}`)).closest('li') as HTMLElement;
    await user.click(within(li).getByRole('button', { name: 'More' }));
}

it('a team chat is renamed and archived from its row; only who started it, or the owner, can delete it', async () => {
    const user = userEvent.setup();
    server.on('PATCH', `${BASE}/chats/c1`, ({ body }) => ({ chat: teamChat({ id: 'c1', ...(body as object) }) }));
    renderTab();
    await openMenu(user, 'c1');
    expect(screen.queryByRole('menuitem', { name: 'Delete chat' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const name = await screen.findByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Launch{Enter}');
    await waitFor(() => expect(server.called('PATCH', `${BASE}/chats/c1`)[0]?.body).toEqual({ title: 'Launch' }));
    await openMenu(user, 'c1');
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(server.called('PATCH', `${BASE}/chats/c1`)[1]?.body).toEqual({ archived: true }));
});

it('a private chat of mine is renamed, moved out of the project and deleted from its row', async () => {
    const user = userEvent.setup();
    server.on('PATCH', '/ai/direct/conversations/d1', { ok: true }).on('PUT', `${BASE}/conversations`, { ok: true }).on('DELETE', '/ai/direct/conversations/d1', { ok: true });
    renderTab();
    await openMenu(user, 'd1');
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), ' v2{Enter}');
    await waitFor(() => expect(server.called('PATCH', '/ai/direct/conversations/d1')[0]?.body).toEqual({ title: 'Private draft v2' }));
    await openMenu(user, 'd1');
    await user.click(screen.getByRole('menuitem', { name: 'Move out of the project' }));
    await waitFor(() => expect(server.called('PUT', `${BASE}/conversations`)[0]?.body).toEqual({ unassign: [{ id: 'd1', type: 'direct' }] }));
    await openMenu(user, 'd1');
    await user.click(screen.getByRole('menuitem', { name: 'Delete chat' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(server.called('DELETE', '/ai/direct/conversations/d1')).toHaveLength(1));
});

it('shows a chat nobody named as untitled, and a preview without its markdown', async () => {
    server.on('GET', `${BASE}/my-chats`, { chats: [{ id: 'd2', type: 'direct', title: 'New Chat', shared: false, updatedAt: recent(20) }] });
    server.on('GET', `${BASE}/chats`, { chats: [teamChat({ id: 'c1', title: 'Kick-off', lastMessage: { authorKind: 'assistant', authorUserId: null, excerpt: '**Yes**, see `the terms`' } })], role: 'editor' });
    renderTab();
    expect(await screen.findByTestId('chat-row-d2')).toHaveTextContent('Untitled chat');
    expect(await screen.findByTestId('chat-row-c1')).toHaveTextContent('Bee: Yes, see the terms');
});

it('a viewer can read and open, but gets no New chat and no way to change who reads a chat', async () => {
    const user = userEvent.setup();
    const props = renderTab({ role: 'viewer' });
    await screen.findByText('Kick-off');
    expect(screen.queryByRole('button', { name: 'New chat' })).not.toBeInTheDocument();
    expect(within((await screen.findByTestId('chat-row-c1')).closest('li') as HTMLElement).queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    await openMenu(user, 'd1');
    expect(screen.queryByRole('menuitem', { name: 'Make team chat' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByTestId('chat-row-t1'));
    expect(props.onOpenThread).toHaveBeenCalledWith({ id: 't1', type: 'direct', agentId: null });
    await user.click(screen.getByTestId('chat-row-c1'));
    expect(props.onOpenSub).toHaveBeenCalledWith('c1');
});

it('a source that could not be read says so instead of reading as empty', async () => {
    server.on('GET', `${BASE}/threads`, reply(500, { error: 'boom' }));
    renderTab();
    expect(await screen.findByTestId('chats-error-threads')).toBeInTheDocument();
    expect(await screen.findByText('Kick-off')).toBeInTheDocument();
});

it('an empty project explains the two kinds of chat', async () => {
    server.on('GET', `${BASE}/chats`, { chats: [], role: 'editor' });
    server.on('GET', `${BASE}/threads`, { threads: [] });
    server.on('GET', `${BASE}/my-chats`, { chats: [] });
    renderTab();
    expect(await screen.findByText(/Talk things through with the team, or ask Bee something on your own/)).toBeInTheDocument();
});

it('with a team chat as sub it shows that chat, and the Chats crumb returns to the list', async () => {
    server.on('GET', `${BASE}/chats/c1`, { chat: teamChat({ id: 'c1', title: 'Kick-off' }), role: 'editor' });
    server.on('GET', `${BASE}/chats/c1/messages`, { messages: [message(1)], hasMore: false });
    server.on('POST', `${BASE}/chats/c1/read`, { ok: true });
    const user = userEvent.setup();
    const props = renderTab({ sub: 'c1' });
    expect(await screen.findByTestId('project-team-chat')).toBeInTheDocument();
    await screen.findByText('Message 1');
    expect(screen.queryByTestId('project-chats-tab')).not.toBeInTheDocument();
    await user.click(within(screen.getByTestId('team-chat-header')).getByRole('button', { name: 'Chats' }));
    expect(props.onOpenSub).toHaveBeenCalledWith(null);
});

it('marks a team chat as being answered while Bee works on it', async () => {
    renderTab();
    await screen.findByText('Kick-off');
    emit(stream, 'chat.ai.started', { payload: { chatId: 'c2' }, transient: true });
    expect(await screen.findByTestId('chat-row-answering')).toBeInTheDocument();
});

it('pins a team chat on the overview for everyone from its row menu; a private chat offers no pin', async () => {
    server.on('GET', `${BASE}/pins`, { items: [] }).on('PUT', `${BASE}/pins`, { ok: true });
    const user = userEvent.setup();
    renderTab();
    const row = (await screen.findByTestId('chat-row-c1')).closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Pin for everyone' }));
    await waitFor(() => expect(server.called('PUT', `${BASE}/pins`)).toHaveLength(1));
    expect(server.called('PUT', `${BASE}/pins`)[0].body).toEqual({ type: 'chat', id: 'c1' });

    const mine = (await screen.findByTestId('chat-row-d1')).closest('li') as HTMLElement;
    await user.click(within(mine).getByRole('button', { name: 'More' }));
    expect(screen.queryByRole('menuitem', { name: 'Pin for everyone' })).toBeNull();
});

it('opens "Just me and Bee" straight away when the Add menu asked for a private chat', async () => {
    const view = renderLive(
        <ProjectChatsTab projectId="p1" project={PROJECT as Project} role="editor" currentUser={{ id: 'u-me', name: 'Tom Me' }}
            sub={null} intent="private" onOpenSub={vi.fn()} onOpenThread={vi.fn()} onStartChat={vi.fn(() => true)} onNavigate={vi.fn()} />,
    );
    expect(await screen.findByRole('dialog', { name: 'Just me and Bee' })).toBeInTheDocument();
    view.unmount();
});
