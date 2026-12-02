// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { TeamChatMessage } from '@/api/queries/projectChats';
import { formatMessageTime, groupMessages, repliesToPrevious, taskTitleFromMessage } from './messageGroups';

const msg = (id: string, minute: number, extra: Partial<TeamChatMessage> = {}): TeamChatMessage => ({
    id, seq: minute, authorKind: 'user', authorUserId: 'u1', agentId: null, content: id, mentions: [], replyTo: null,
    createdAt: `2026-10-01T10:${String(minute).padStart(2, '0')}:00Z`, editedAt: null, deleted: false, ...extra,
});

describe('repliesToPrevious', () => {
    it('marks a reply to the message right above it, across a change of author', () => {
        const groups = groupMessages([
            msg('a', 0),
            msg('b', 1, { authorKind: 'assistant', authorUserId: null, replyTo: 'a' }),
        ], []);
        expect([...repliesToPrevious(groups)]).toEqual(['b']);
    });

    it('keeps the quote when something else stands between', () => {
        const groups = groupMessages([
            msg('a', 0),
            msg('x', 1, { authorUserId: 'u2' }),
            msg('b', 2, { authorKind: 'assistant', authorUserId: null, replyTo: 'a' }),
        ], []);
        expect(repliesToPrevious(groups).size).toBe(0);
    });
});

it('makes a clean task title from a heading or a whole sentence', () => {
    expect(taskTitleFromMessage('Here is the rollout plan.\n\n## **Prepare the customer portal pilot**\n\n- Send invitations')).toBe('Prepare the customer portal pilot');
    expect(taskTitleFromMessage('> Review the [pilot notes](https://example.test). Then confirm the date.')).toBe('Review the pilot notes');
    expect(taskTitleFromMessage('One very long opening '.repeat(20))).toBe('');
});

it('shows a 24-hour clock in every language', () => {
    const at = new Date();
    at.setHours(21, 45, 0, 0);
    for (const locale of ['en', 'en-US', 'nl']) expect(formatMessageTime(at.toISOString(), locale)).toBe('21:45');
});
