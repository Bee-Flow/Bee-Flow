// What a team chat tells its members when the AI did not answer: a failure
// that survives the refetch right after it, the stored notice that survives a
// reload, and the hint (with "Ask AI") for a question that did not ask it.

import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import ProjectTeamChat from './ProjectTeamChat';
import { emit, installServer, MEMBERS, message, PROJECT, renderLive, teamChat, type StreamHolder, type TestServer } from './teamChatTestKit';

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
        .on('GET', CHAT, { chat: teamChat({ aiState: { status: 'idle', threadId: null } }), role: 'editor' })
        .on('GET', `${CHAT}/messages`, ({ query }) => (query.after ? { messages: [], hasMore: false } : { messages: [message(1)], hasMore: false }))
        .on('POST', `${CHAT}/read`, { ok: true })
        .on('POST', '/api/projects/p1/presence', { ok: true })
        .on('POST', '/api/projects/p1/typing', { ok: true })
        .on('GET', '/agents', []);
});

const renderChat = () => renderLive(
    <ProjectTeamChat projectId="p1" project={PROJECT} role="editor" currentUser={{ id: 'u-me', name: 'Tom Me' }} chatId="c1" onBack={vi.fn()} />,
);

it('keeps "the AI could not answer" when the chat refetches right after the failure', async () => {
    renderChat();
    await screen.findByText('Message 1');
    const before = server.called('GET', CHAT).length;
    emit(stream, 'chat.ai.finished', { payload: { chatId: 'c1', status: 'failed' }, transient: true });
    await waitFor(() => expect(server.called('GET', CHAT).length).toBeGreaterThan(before));
    expect(await screen.findByText('The AI could not answer. Try asking again.')).toBeInTheDocument();
});

it('shows the stored notice of an unanswered question, so it survives a reload', async () => {
    server.on('GET', `${CHAT}/messages`, ({ query }) => (query.after ? { messages: [], hasMore: false } : {
        messages: [message(1), message(2, { authorKind: 'system', authorUserId: 'u-ada', content: '', notice: 'ai_failed' })], hasMore: false,
    }));
    renderChat();
    expect(await screen.findByText('The AI could not answer this message.')).toBeInTheDocument();
});

it('tells the member the AI only answers when asked, and Ask AI asks it about that message', async () => {
    server
        .on('POST', `${CHAT}/messages`, { message: message(2, { authorUserId: 'u-me', content: 'Who is the key user?' }), ai: { status: 'skipped', reason: 'not_mentioned' } })
        .on('POST', `${CHAT}/messages/m2/ask`, { ai: { status: 'queued' } });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Who is the key user?{Enter}');
    expect(await screen.findByText('The AI only answers when you ask it.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ask AI about this' }));
    await waitFor(() => expect(server.called('POST', `${CHAT}/messages/m2/ask`)).toHaveLength(1));
    expect(await screen.findByText('AI assistant is answering…')).toBeInTheDocument();
    expect(screen.queryByText('The AI only answers when you ask it.')).not.toBeInTheDocument();
});

it('says nothing about the AI for a remark that is not a question while colleagues are around', async () => {
    server.on('POST', `${CHAT}/messages`, { message: message(2, { authorUserId: 'u-me', content: 'Done with the draft' }), ai: { status: 'skipped', reason: 'not_mentioned' } });
    const user = userEvent.setup();
    renderChat();
    await screen.findByText('Message 1');
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Done with the draft{Enter}');
    await screen.findByText('Done with the draft');
    expect(screen.queryByText('The AI only answers when you ask it.')).not.toBeInTheDocument();
});
