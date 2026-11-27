import { useState } from 'react';
import ReportProblemDialog from '@/components/feedback/ReportProblemDialog';
import type { ReportMessage, ReportPrefill } from '@/api/queries/problemReports';
import { messageContentToText } from '@/utils/messageShape';
import type { ChatMessage } from './messageTypes';
import type { FeedbackAgent } from './useMessageActions';

/**
 * "Report a problem" from an answer: the error card's "Report to my administrator" and the thumbs-down form. The report carries the
 * failure's reference, the conversation id, the agent and model, and the step timings of this answer; the
 * conversation itself only when the member adds it, and never from an incognito chat.
 */
export interface ReportSource {
    msg: ChatMessage;
    allMessages?: ChatMessage[];
    conversationId?: string | null;
    agentId?: string | null;
    selectedAgent?: FeedbackAgent | null;
    incognito?: boolean;
}

/** The step timings of an answer (numbers only). */
function timingsOf(msg: ChatMessage): Array<{ stage: string; ms: number }> {
    return (msg.phaseTrail || [])
        .filter((p) => typeof p.durationMs === 'number' && Number.isFinite(p.durationMs))
        .map((p) => ({ stage: String(p.stage).slice(0, 40), ms: Math.round(p.durationMs as number) }))
        .slice(0, 20);
}

/** The conversation as a report attaches it: who said it and the text, nothing else. */
function conversationOf(messages: ChatMessage[]): ReportMessage[] {
    return messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
            role: String(m.role),
            content: messageContentToText(m.content).slice(0, 100_000),
            timestamp: typeof m.timestamp === 'string' || typeof m.timestamp === 'number' ? m.timestamp : null,
        }));
}

function reportPrefillOf(src: ReportSource): ReportPrefill {
    const { msg } = src;
    const all = src.allMessages || [];
    return {
        correlationId: typeof msg.errorRef === 'string' ? msg.errorRef : null,
        conversationId: src.conversationId ?? null,
        agentId: src.agentId ?? null,
        agentName: src.selectedAgent?.name || (typeof msg.respondingAgentName === 'string' ? msg.respondingAgentName : null),
        model: (typeof msg.model === 'string' ? msg.model : null) || src.selectedAgent?.model || null,
        timings: timingsOf(msg),
        ...(src.incognito || all.length === 0 ? {} : { conversation: () => conversationOf(all) }),
    };
}

/** The dialog and its opener, one per message. */
export function useReportFromMessage(src: ReportSource) {
    const [open, setOpen] = useState(false);
    const dialog = open
        ? <ReportProblemDialog open onClose={() => setOpen(false)} prefill={reportPrefillOf(src)} />
        : null;
    return { openReport: () => setOpen(true), reportDialog: dialog };
}
