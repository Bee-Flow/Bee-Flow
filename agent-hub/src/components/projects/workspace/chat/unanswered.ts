// The questions Bee failed to answer and that are still the last thing said where they were asked: the chat, or a thread.

import { useMemo } from 'react';
import type { TeamChatMessage } from '@/api/queries/projectChats';

interface UnansweredQuestion { noticeId: string; questionId: string; askedBy: string | null; threadId: string | null }

/** Per conversation, the failure it ends with and the question before it; messages are in order. */
function unansweredQuestions(messages: TeamChatMessage[]): UnansweredQuestion[] {
    const last = new Map<string, TeamChatMessage>();
    for (const m of messages) if (!m.deleted) last.set(m.threadId || '', m);
    return [...last].flatMap(([thread, notice]) => {
        if (notice.notice !== 'ai_failed') return [];
        const question = [...messages].reverse().find(m => m.seq < notice.seq && !m.deleted && m.authorKind === 'user'
            && m.authorUserId === notice.authorUserId && ((m.threadId || '') === thread || m.id === thread));
        return question ? [{ noticeId: notice.id, questionId: question.id, askedBy: notice.authorUserId, threadId: thread || null }] : [];
    });
}

type AskNow = (pending: { text: string; threadId: string | null; askLater: { messageId: string; modelTier: string | null } }) => void;

/** Per failure notice, the reader's own question asked again; and whether the chat itself ends with such a notice. */
export function useAskAgain(messages: TeamChatMessage[], me: string | null, allowed: boolean, askNow: AskNow) {
    const unanswered = useMemo(() => unansweredQuestions(messages), [messages]);
    const tryAgain = useMemo(() => new Map(unanswered.filter(u => allowed && u.askedBy === me).map(u => [
        u.noticeId, () => askNow({ text: '', threadId: u.threadId, askLater: { messageId: u.questionId, modelTier: null } }),
    ])), [unanswered, allowed, me, askNow]);
    return { tryAgain, saidInChat: unanswered.some(u => !u.threadId) };
}
