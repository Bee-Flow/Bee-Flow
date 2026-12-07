/**
 * "Report to my administrator": one POST to the workspace's own server. The
 * conversation goes along only when the person added it.
 */

import { api } from '@/core/api/client';

import { conversationSnapshot } from '../model/feedback';
import type { ChatMessage } from '../model/types';

export interface ProblemReport {
    comment: string;
    conversationId?: string | null;
    agentId?: string | null;
    agentName?: string | null;
    /** What the person chose to add: the whole conversation, or nothing. */
    conversation?: readonly ChatMessage[];
    screen: string;
}

/** The newest messages the report may carry, as on the web. */
const MAX_MESSAGES = 200;

export async function postProblemReport(report: ProblemReport): Promise<void> {
    // Only the keys the report route accepts: it refuses any other (a rating's id or model) with a 400.
    const messages = report.conversation
        ? conversationSnapshot(report.conversation)
              .slice(-MAX_MESSAGES)
              .map(({ role, content, timestamp }) => ({ role, content, timestamp: timestamp ?? null }))
        : [];
    await api.post('/api/feedback/report', {
        comment: report.comment.trim(),
        conversationId: report.conversationId ?? null,
        conversation: messages.length > 0 ? messages : null,
        screen: report.screen.slice(0, 200),
        agentId: report.agentId ?? null,
        agentName: report.agentName ?? null,
    });
}
