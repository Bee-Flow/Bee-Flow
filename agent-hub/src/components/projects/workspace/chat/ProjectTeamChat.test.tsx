import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUndoCapture } from '../undoTestKit';
import ProjectTeamChat from './ProjectTeamChat';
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

const CHAT = '/api/projects/p1/chats/c1';
let server: TestServer;

beforeEach(() => {
    fetchMock.mockReset();
    stream.onEvent = null;
    server = installServer(fetchMock)
        .on('GET', '/api/projects/p1/members', MEMBERS)
        .on('GET', CHAT, { chat: teamChat(), role: 'editor' })
        .on('GET', `${CHAT}/messages`, ({ query }) => (query.after ? { messages: [], hasMore: false } : {
            messages: [message(1), message(2, { authorKind: 'assistant', authorUserId: null, content: '**Hi** there' })],
            hasMore: false,
        }))
        .on('PATCH', CHAT, ({ body }) => ({ chat: teamChat(body) }))
        .on('POST', `${CHAT}/read`, { ok: true })
        .on('POST', '/api/projects/p1/presence', { ok: true })
        .on('POST', '/api/projects/p1/typing', { ok: true })
        .on('GET', '/agents', []);
});

function renderChat(role: 'owner' | 'editor' | 'viewer' = 'editor') {
    const onBack = vi.fn();
    const view = renderLive(
        <ProjectTeamChat projectId="p1" project={PROJECT} role={role} currentUser={{ id: 'u-me', name: 'Tom Me' }} chatId="c1" onBack={onBack} />,
    );
    return { ...view, onBack };
}

it('shows the messages with their authors, and Bee answer through the markdown renderer', async () => {
    renderChat();
    expect(await screen.findByText('Message 1')).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByTestId('markdown')).toHaveTextContent('**Hi** there');
    expect(screen.getAllByText('Bee').length).toBeGreaterThan(0);
});

it('marks the chat read up to the newest message', async () => {
    renderChat();
    await waitFor(() => expect(server.called('POST', `${CHAT}/read`)[0]?.body).toEqual({ seq: 2 }));
});

it('shows a sent message at once, then the confirmed one', async () => {
    let release: (v: unknown) => void = () => {};
    server.on('POST', `${CHAT}/messages`, () => new Promise((resolve) => { release = resolve; }));
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Hello team{Enter}');

    expect(screen.getByText('Hello team')).toBeInTheDocument();
    expect(screen.getByText('Sending…')).toBeInTheDocument();
    const sent = server.called('POST', `${CHAT}/messages`)[0].body;
    expect(sent).toMatchObject({ content: 'Hello team', mentions: [], askAi: false, replyTo: null });
    expect(typeof sent.clientMsgId).toBe('string');

    release({ message: message(3, { authorUserId: 'u-me', content: 'Hello team' }), ai: { status: 'skipped' } });
    expect(await screen.findByTestId('team-chat-message-m3')).toHaveTextContent('Hello team');
    expect(screen.queryByText('Sending…')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('');
});

it('keeps a refused message as not sent, and a retry resends it with the same id', async () => {
    // The client retries a 503 once by itself, so the first TWO attempts fail.
    let attempt = 0;
    server.on('POST', `${CHAT}/messages`, () => {
        attempt += 1;
        return attempt <= 2
            ? reply(503, { error: 'The project key is not available right now.', code: 'PROJECT_KEY_UNAVAILABLE' })
            : { message: message(3, { authorUserId: 'u-me', content: 'Try me' }), ai: { status: 'skipped' } };
    });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Try me{Enter}');

    // The refusal is said from its code in the reader's language, not in the
    // server's English (the sentence the server sent is only the fallback).
    expect(await screen.findByText(/Not sent\. The project’s encryption key is not available right now/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Try again/ }));

    expect(await screen.findByTestId('team-chat-message-m3')).toHaveTextContent('Try me');
    const posts = server.called('POST', `${CHAT}/messages`);
    expect(posts).toHaveLength(3);
    expect(new Set(posts.map(p => p.body.clientMsgId)).size).toBe(1);
    expect(screen.queryByText(/Not sent/)).not.toBeInTheDocument();
});

it('discarding a message that was not sent removes it', async () => {
    server.on('POST', `${CHAT}/messages`, reply(400, { error: 'Too long.' }));
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Bye{Enter}');
    await screen.findByText(/Not sent/);
    await user.click(screen.getByRole('button', { name: /Discard/ }));
    expect(screen.queryByText('Bye')).not.toBeInTheDocument();
});

it('@ opens the member menu; picking a name inserts it and sends the mention', async () => {
    server.on('POST', `${CHAT}/messages`, { message: message(3, { authorUserId: 'u-me' }), ai: { status: 'skipped' } });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'Hi @ad');

    const menu = await screen.findByRole('listbox', { name: 'Mention someone' });
    expect(within(menu).getByRole('option', { name: /Ada Lovelace/ })).toBeInTheDocument();
    expect(within(menu).queryByRole('option', { name: /Tom Me/ })).not.toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(box).toHaveValue('Hi @Ada Lovelace ');

    await user.keyboard('look{Enter}');
    await waitFor(() => expect(server.called('POST', `${CHAT}/messages`)).toHaveLength(1));
    expect(server.called('POST', `${CHAT}/messages`)[0].body).toMatchObject({ content: 'Hi @Ada Lovelace look', mentions: ['u-ada'], askAi: false });
});

it('picking Bee from the menu asks it to answer, and shows it answering', async () => {
    server.on('POST', `${CHAT}/messages`, { message: message(3, { authorUserId: 'u-me' }), ai: { status: 'queued' } });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), '@A');
    const menu = await screen.findByRole('listbox', { name: 'Mention someone' });
    await user.click(within(menu).getByRole('option', { name: /Bee/ }));
    await user.keyboard('summarise please{Enter}');

    await waitFor(() => expect(server.called('POST', `${CHAT}/messages`)[0]?.body).toMatchObject({ content: '@Bee summarise please', askAi: true }));
    expect(await screen.findByText('Bee is answering…')).toBeInTheDocument();
});

it('a viewer reads the chat but cannot post, rename or change the AI mode', async () => {
    renderChat('viewer');
    await screen.findByText('Message 1');
    expect(screen.queryByRole('textbox', { name: 'Message' })).not.toBeInTheDocument();
    expect(screen.getByText('You can read this chat. Only editors can post in it.')).toBeInTheDocument();
    // The menu holds one thing for a viewer: how Bee takes part, to read, not to change.
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Chat actions' }));
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Bee answers…']);
    await user.click(screen.getByRole('menuitem', { name: 'Bee answers…' }));
    const dialog = await screen.findByRole('dialog', { name: 'When Bee answers in this chat' });
    expect(within(dialog).getByRole('radio', { name: 'Bee answers: when mentioned' })).toBeChecked();
    for (const radio of within(dialog).getAllByRole('radio')) expect(radio).toBeDisabled();
});

/** "Bee answers…" from the chat's menu. */
async function openBeeAnswers(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'Chat actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Bee answers…' }));
    return screen.findByRole('dialog', { name: 'When Bee answers in this chat' });
}

it('has one way back, the breadcrumb, a chip that says who reads along, and a line on how to ask Bee', async () => {
    const user = userEvent.setup();
    const { onBack } = renderChat();
    await screen.findByText('Message 1');
    const header = within(screen.getByTestId('team-chat-header'));
    expect(header.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('Projects/Launch plan/Chats/');
    expect(header.getByTestId('home-chip')).toHaveTextContent('Team chat · 4');
    expect(screen.queryByRole('button', { name: 'Back to chats' })).not.toBeInTheDocument();
    expect(screen.getByTestId('team-chat-intro')).toHaveTextContent('Everyone in Launch plan can read this chat. Type @Bee to ask Bee.');
    await user.click(header.getByRole('button', { name: 'Chats' }));
    expect(onBack).toHaveBeenCalled();
});

it('names no team in the header when you are the only member of the project', async () => {
    server.on('GET', '/api/projects/p1/members', { ...MEMBERS, ownerId: 'u-me', members: [], people: { 'u-me': MEMBERS.people['u-me'] } });
    renderChat();
    await screen.findByText('Message 1');
    expect(within(screen.getByTestId('team-chat-header')).queryByTestId('home-chip')).not.toBeInTheDocument();
});

it('shows every message as a row from the left with its author and the time, my own included', async () => {
    server.on('GET', `${CHAT}/messages`, ({ query }) => (query.after ? { messages: [], hasMore: false } : {
        messages: [message(1), message(2, { authorUserId: 'u-me', content: 'My own words' })], hasMore: false,
    }));
    renderChat();
    await screen.findByText('My own words');
    const groups = screen.getAllByTestId('team-chat-group');
    expect(groups).toHaveLength(2);
    expect(groups.map(group => within(group).getByTestId('team-chat-author').textContent)).toEqual(['Ada Lovelace', 'Tom Me']);
    for (const group of groups) {
        expect(group.className).not.toContain('flex-row-reverse');
        expect(group.querySelector('time')).not.toBeNull();
        expect(group.querySelector('.ml-auto.rounded-2xl')).toBeNull();
    }
});

it('puts "Based on" under an answer of Bee, with the project items it was given', async () => {
    server.on('GET', '/api/projects/p1/resources', { role: 'editor', documents: [], notebooks: [], meetings: [{ id: 'mt-1', title: 'Office move meeting' }] });
    server.on('GET', `${CHAT}/messages`, ({ query }) => (query.after ? { messages: [], hasMore: false } : {
        messages: [message(1), message(2, {
            authorKind: 'assistant', authorUserId: null, content: 'The keys are at the reception.',
            aiMeta: { tier: null, requestedTier: null, redacted: 0, categories: [], usedSources: [{ kind: 'meeting', id: 'mt-1' }] },
        })],
        hasMore: false,
    }));
    renderChat();
    expect(await screen.findByTestId('answer-based-on')).toHaveTextContent('Based on: Office move meeting');
});

it('has the standard composer: the one "+" menu and Send, and no separate Ask button', async () => {
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    const composer = within(screen.getByTestId('team-chat-composer'));
    expect(composer.getByRole('form', { name: 'Message the team' })).toBeInTheDocument();
    // The same controls as on the home screen: "+", (the microphone where the browser has one,) Send.
    expect(composer.getByTestId('composer-tools-button')).toBeInTheDocument();
    expect(composer.getByTestId('send-message-button')).toBeInTheDocument();
    expect(composer.queryByRole('button', { name: /Ask Bee/ })).not.toBeInTheDocument();
    expect(composer.queryByRole('button', { name: 'Template' })).not.toBeInTheDocument();
    await user.click(composer.getByTestId('composer-tools-button'));
    expect(await screen.findByTestId('composer-tool-bee-answers')).toHaveTextContent('Bee answers: when mentioned');
    expect(await screen.findByTestId('composer-tool-mention-item')).toHaveTextContent('From this project');
    expect(screen.queryByTestId('composer-tool-attach')).not.toBeInTheDocument();
    expect(screen.queryByTestId('composer-tool-web-search')).not.toBeInTheDocument();
});

it('adds a mentioned meeting to the source bar, and sends it as a reference', async () => {
    server.on('GET', '/api/projects/p1/resources', { role: 'editor', documents: [], notebooks: [], meetings: [{ id: 'mt-1', title: 'Office move meeting' }] });
    server.on('POST', `${CHAT}/messages`, { message: message(3, { authorUserId: 'u-me' }), ai: { status: 'queued' } });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    expect(screen.queryByTestId('chat-source-bar')).not.toBeInTheDocument();
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '@Bee what was agreed in @Off');
    await user.click(within(await screen.findByRole('listbox', { name: 'Mention someone' })).getByRole('option', { name: /Office move meeting/ }));
    const bar = within(await screen.findByTestId('chat-source-bar'));
    expect(bar.getByText('Sources (1)')).toBeInTheDocument();
    expect(bar.getByTestId('chat-source-chip')).toHaveTextContent('Office move meeting');
    await user.type(box, '{Enter}');
    await waitFor(() => expect(server.called('POST', `${CHAT}/messages`)[0]?.body).toMatchObject({
        askAi: true, refs: [{ kind: 'meeting', id: 'mt-1' }],
    }));
});

it('asks Bee for the older @AI too', async () => {
    server.on('POST', `${CHAT}/messages`, { message: message(3, { authorUserId: 'u-me' }), ai: { status: 'queued' } });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), '@AI summarise please{Escape}{Enter}');
    await waitFor(() => expect(server.called('POST', `${CHAT}/messages`)[0]?.body).toMatchObject({ content: '@AI summarise please', askAi: true }));
});

it('changing the AI mode patches the chat', async () => {
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    const dialog = await openBeeAnswers(user);
    expect(within(dialog).getAllByRole('radio').map(radio => radio.getAttribute('value'))).toEqual(['mention', 'auto', 'off']);
    await user.click(within(dialog).getByRole('radio', { name: 'Bee answers: never' }));
    await waitFor(() => expect(server.called('PATCH', CHAT)[0]?.body).toEqual({ aiMode: 'off' }));
    await waitFor(() => expect(within(dialog).getByRole('radio', { name: 'Bee answers: never' })).toBeChecked());
});

it('puts the AI mode back when the server refuses the change', async () => {
    server.on('PATCH', CHAT, reply(403, { error: 'Only editors can change this chat.' }));
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    const dialog = await openBeeAnswers(user);
    await user.click(within(dialog).getByRole('radio', { name: 'Bee answers: never' }));
    await waitFor(() => expect(server.called('PATCH', CHAT)).toHaveLength(1));
    await waitFor(() => expect(within(dialog).getByRole('radio', { name: 'Bee answers: when mentioned' })).toBeChecked());
});

it('a live "message created" event pulls the new message after the newest one held', async () => {
    renderChat();
    await screen.findByText('Message 1');
    server.on('GET', `${CHAT}/messages`, ({ query }) => ({
        messages: query.after === '2' ? [message(3, { content: 'Fresh news' })] : [], hasMore: false,
    }));
    emit(stream, 'chat.message.created', { payload: { chatId: 'c1', messageId: 'm3', seq: 3, authorKind: 'user' } });
    expect(await screen.findByText('Fresh news')).toBeInTheDocument();
    expect(server.called('GET', `${CHAT}/messages`).some(c => c.query.after === '2')).toBe(true);
});

it('shows who is typing, Bee at work, and an AI that could not answer', async () => {
    renderChat();
    await screen.findByText('Message 1');
    emit(stream, 'presence.typing', { actorId: 'u-ada', conversationId: 'c1', transient: true });
    expect(await screen.findByText('Ada Lovelace is typing…')).toBeInTheDocument();

    emit(stream, 'chat.ai.started', { actorId: 'u-ada', payload: { chatId: 'c1' }, transient: true });
    expect(await screen.findByText('Preparing context…')).toBeInTheDocument();
    emit(stream, 'chat.ai.progress', { payload: { chatId: 'c1', status: 'answering' }, transient: true });
    expect(await screen.findByText('Bee is answering…')).toBeInTheDocument();

    emit(stream, 'chat.ai.finished', { payload: { chatId: 'c1', status: 'failed' }, transient: true });
    expect(await screen.findByText('Bee could not answer. Try asking again.')).toBeInTheDocument();
    expect(screen.queryByText('Bee is answering…')).not.toBeInTheDocument();
});

it('says plainly when privacy protection stopped Bee', async () => {
    renderChat();
    await screen.findByText('Message 1');
    emit(stream, 'chat.ai.finished', { payload: { chatId: 'c1', status: 'blocked' }, transient: true });
    expect(await screen.findByText('Privacy protection stopped Bee from answering this message.')).toBeInTheDocument();
});

it('tells the author when Bee is over its usage limit', async () => {
    server.on('POST', `${CHAT}/messages`, { message: message(3, { authorUserId: 'u-me' }), ai: { status: 'skipped', reason: 'limit' } });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), '@ai help{Enter}');
    expect(await screen.findByText('Bee did not answer: the AI usage limit has been reached.')).toBeInTheDocument();
});

it('a message that cannot be decrypted says so instead of showing anything', async () => {
    server.on('GET', `${CHAT}/messages`, { messages: [message(1, { content: '', unreadable: true })], hasMore: false });
    renderChat();
    expect(await screen.findByText('This message could not be decrypted.')).toBeInTheDocument();
});

it('ignores events about another chat', async () => {
    renderChat();
    await screen.findByText('Message 1');
    emit(stream, 'chat.ai.started', { payload: { chatId: 'other' }, transient: true });
    emit(stream, 'presence.typing', { actorId: 'u-ada', conversationId: 'other', transient: true });
    expect(screen.queryByTestId('team-chat-typing')).not.toBeInTheDocument();
});

it('says so when the open chat is deleted, and goes back on request', async () => {
    const user = userEvent.setup();
    const { onBack } = renderChat();
    await screen.findByText('Message 1');
    emit(stream, 'chat.deleted', { payload: { chatId: 'c1' } });
    expect(await screen.findByText('This chat was deleted, or you no longer have access to it.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to chats' }));
    expect(onBack).toHaveBeenCalled();
});

it('a chat the caller may not open reads as gone, not as an empty chat', async () => {
    server.on('GET', CHAT, reply(404, { error: 'Not found' }));
    renderChat();
    expect(await screen.findByTestId('team-chat-unavailable')).toHaveTextContent('This chat was deleted, or you no longer have access to it.');
    expect(screen.queryByTestId('team-chat-empty')).not.toBeInTheDocument();
});

it('Reply, Edit and Delete are reachable from the keyboard: the bar hides by opacity, never by display', async () => {
    server.on('GET', `${CHAT}/messages`, ({ query }) => (query.after ? { messages: [], hasMore: false } : {
        messages: [message(1, { authorUserId: 'u-me', content: 'My own words' })], hasMore: false,
    }));
    const user = userEvent.setup();
    renderChat();
    const mine = await screen.findByTestId('team-chat-message-m1');
    const bar = within(mine).getByTestId('team-chat-message-actions');
    // jsdom applies no Tailwind, so the classes are what a browser would hide it with.
    expect(bar.className.split(/\s+/)).not.toContain('hidden');
    expect(bar).toHaveClass('md:opacity-0', 'md:group-focus-within/msg:opacity-100', 'md:group-hover/msg:opacity-100');
    // A tap on the message focuses it (a touch screen has no hover), without making it a tab stop.
    await user.click(within(mine).getByText('My own words'));
    expect(mine).toHaveFocus();
    expect(mine).toHaveAttribute('tabindex', '-1');

    const edit = within(mine).getByRole('button', { name: 'Edit' });
    for (let i = 0; i < 60 && document.activeElement !== edit; i++) await user.tab();
    expect(edit).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(within(mine).getByRole('textbox', { name: 'Edit message' })).toHaveValue('My own words');
});

it('a chat whose mode the organisation withdrew says it is limited, and why Bee stayed quiet', async () => {
    server.on('GET', CHAT, { chat: teamChat({ aiMode: 'always', effectiveAiMode: 'mention' }), role: 'editor' });
    server.on('POST', `${CHAT}/messages`, { message: message(3, { authorUserId: 'u-me' }), ai: { status: 'skipped', reason: 'ai_mode_not_allowed' } });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    const dialog = await openBeeAnswers(user);
    expect(within(dialog).getByTestId('team-chat-mode-withdrawn')).toHaveTextContent('Bee only answers when someone mentions it');
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'hello{Enter}');
    expect(await screen.findByText('Your organisation no longer lets Bee answer every message here. Mention @Bee to ask it.')).toBeInTheDocument();
});

describe('deleting a message offers Undo', () => {
    const undo = useUndoCapture();
    const DELETE = `${CHAT}/messages/m1`;

    it('hides the message at once and deletes it for real only when the toast runs out', async () => {
        server.on('DELETE', DELETE, { ok: true });
        const user = userEvent.setup();
        renderChat('owner');
        await screen.findByText('Message 1');
        await user.click(within(screen.getByTestId('team-chat-message-m1')).getByRole('button', { name: 'Delete message' }));
        expect(screen.queryByText('Message 1')).not.toBeInTheDocument();
        expect(server.called('DELETE', DELETE)).toHaveLength(0);
        act(() => undo.last().onExpire());
        await waitFor(() => expect(server.called('DELETE', DELETE)).toHaveLength(1));
    });

    it('brings the message back on Undo and never calls the API', async () => {
        server.on('DELETE', DELETE, { ok: true });
        const user = userEvent.setup();
        renderChat('owner');
        await screen.findByText('Message 1');
        await user.click(within(screen.getByTestId('team-chat-message-m1')).getByRole('button', { name: 'Delete message' }));
        act(() => undo.last().onUndo());
        expect(await screen.findByText('Message 1')).toBeInTheDocument();
        expect(server.called('DELETE', DELETE)).toHaveLength(0);
    });
});
