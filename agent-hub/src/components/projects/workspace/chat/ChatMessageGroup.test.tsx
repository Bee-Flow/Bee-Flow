import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TeamChatMessage } from '@/api/queries/projectChats';
import ChatMessageGroup from './ChatMessageGroup';
import type { MessageContext } from './ChatMessageBubble';
import type { MessageGroup } from './messageGroups';

const message: TeamChatMessage = {
    id: 'm1', seq: 1, authorKind: 'assistant', authorUserId: null, agentId: null, content: 'Hello', mentions: [], replyTo: null,
    createdAt: '2026-10-01T10:00:00Z', editedAt: null, deleted: false,
};
const group = (extra: Partial<MessageGroup> = {}): MessageGroup => ({
    key: 'g1', authorKind: 'assistant', authorUserId: null, agentId: null, createdAt: message.createdAt,
    items: [{ type: 'message', key: 'm1', message }], ...extra,
});
const ctx = (extra: Partial<MessageContext> = {}): MessageContext => ({
    currentUserId: 'me', isProjectOwner: false, canPost: true, nameOf: () => 'Someone', assistantName: () => 'AI assistant', mentionTokens: [],
    findMessage: () => undefined, onDelete: vi.fn(), onEdit: vi.fn(), onRetry: vi.fn(), onDiscard: vi.fn(), onNotHelpful: vi.fn(),
    ...extra,
} as MessageContext);

const renderGroup = (g: MessageGroup, c: MessageContext) => render(<ol><ChatMessageGroup group={g} ctx={c} /></ol>);

describe('the AI assistant\'s avatar in a team chat', () => {
    it('wears the project\'s own icon', () => {
        renderGroup(group(), ctx({ aiIcon: '🚀' }));
        expect(screen.getByText('🚀')).toBeInTheDocument();
    });

    it('keeps the plain AI mark when there is no icon, and an agent keeps its own mark', () => {
        const { container, unmount } = renderGroup(group(), ctx());
        expect(container.querySelector('svg')).toBeTruthy();
        unmount();
        renderGroup(group({ agentId: 'agent-1' }), ctx({ aiIcon: '🚀' }));
        expect(screen.queryByText('🚀')).not.toBeInTheDocument();
    });
});

describe('every message is a row from the left', () => {
    const own: TeamChatMessage = { ...message, id: 'u1', authorKind: 'user', authorUserId: 'me', content: 'What I typed' };
    const theirs: TeamChatMessage = { ...message, id: 'u2', authorKind: 'user', authorUserId: 'jan', content: 'What Jan typed' };
    const userGroup = (m: TeamChatMessage, id: string): MessageGroup => ({ key: m.id, authorKind: 'user', authorUserId: id, agentId: null, createdAt: m.createdAt, items: [{ type: 'message', key: m.id, message: m }] });
    const named = (id: string | null | undefined) => (id === 'me' ? 'Me' : 'Jan Test');

    it('shows my own message like anybody\'s: on the left, with my name and the time, without a bubble', () => {
        renderGroup(userGroup(own, 'me'), ctx({ nameOf: named }));
        const row = screen.getByTestId('team-chat-group');
        expect(row.className).not.toContain('flex-row-reverse');
        expect(screen.getByTestId('team-chat-author')).toHaveTextContent('Me');
        expect(row.querySelector('time')).not.toBeNull();
        expect(screen.getByTestId('team-chat-message-u1').className).not.toContain('ml-auto');
        expect(screen.getByTestId('team-chat-message-u1').className).not.toContain('rounded-2xl');
        expect(screen.getByText('What I typed')).toBeInTheDocument();
    });

    it('shows a colleague the same way, with their name', () => {
        renderGroup(userGroup(theirs, 'jan'), ctx({ nameOf: named }));
        expect(screen.getByTestId('team-chat-group').className).not.toContain('flex-row-reverse');
        expect(screen.getByTestId('team-chat-message-u2').className).not.toContain('rounded-2xl');
        expect(screen.getByTestId('team-chat-author')).toHaveTextContent('Jan Test');
    });

    it('shows Bee the same way, under its own name', () => {
        renderGroup(group(), ctx({ nameOf: named }));
        expect(screen.getByTestId('team-chat-group').className).not.toContain('flex-row-reverse');
        expect(screen.getByTestId('team-chat-author')).toHaveTextContent('AI assistant');
    });
});

describe('a person\'s colour in the chat', () => {
    const own: TeamChatMessage = { ...message, id: 'u1', authorKind: 'user', authorUserId: 'me', content: 'Mine' };
    const theirs: TeamChatMessage = { ...message, id: 'u2', authorKind: 'user', authorUserId: 'jan', content: 'Theirs' };
    const g = (m: TeamChatMessage, id: string): MessageGroup => ({ key: m.id, authorKind: 'user', authorUserId: id, agentId: null, createdAt: m.createdAt, items: [{ type: 'message', key: m.id, message: m }] });
    const colors: Record<string, string> = { me: '#22c55e', jan: '#f43f5e' };
    const withColors = () => ctx({ colorOf: (id) => colors[id || ''] || '#64748b', nameOf: (id) => (id === 'me' ? 'Me' : 'Jan Test') });

    it('paints a colleague\'s name in their colour, kept readable by the theme\'s ink', () => {
        renderGroup(g(theirs, 'jan'), withColors());
        const name = screen.getByText('Jan Test');
        expect(name.getAttribute('style')).toContain('#f43f5e');
        expect(name.getAttribute('style')).toContain('var(--text-primary)');
    });
});

