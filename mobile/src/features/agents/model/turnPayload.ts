/**
 * The body of one agent turn — POST /agents/:id/chat/stream, less the
 * `agentId` and `stream` the hook adds. Mirrors the agent branch of
 * agent-hub's useChatEngine; the field names are the contract.
 */

import type { ComposerSettings, IncognitoSession } from '@/features/chat';

import type { AgentTurnPayload } from './types';

export interface AgentTurnInput {
    text: string;
    attachments: AgentTurnPayload['attachments'];
    conversationId: string | null;
    settings: ComposerSettings;
    history: NonNullable<AgentTurnPayload['history']>;
    /** Set while an incognito chat is on: nothing is stored, and no files go. */
    incognito?: IncognitoSession | null;
}

export function agentTurnPayload(input: AgentTurnInput): Omit<AgentTurnPayload, 'agentId' | 'stream'> {
    const { settings, incognito } = input;
    const conversationId = incognito ? null : input.conversationId;
    return {
        message: input.text,
        conversationId: conversationId ?? undefined,
        // A file would have to be stored to be read.
        attachments: incognito ? [] : input.attachments,
        memoryWriteEnabled: true,
        webSearchEnabled: settings.webSearchEnabled,
        // History only for a brand-new conversation: for a persisted one the
        // server reads conversation_messages, the durable copy. An incognito
        // chat has no durable copy, so every turn carries its own.
        ...(conversationId ? {} : { history: input.history }),
        // Omitted unless overridden — the agent's own configured model is the
        // point of an agent.
        ...(settings.modelTier !== 'auto' ? { modelTier: settings.modelTier } : {}),
        ...(settings.reasoningEffort ? { reasoningEffort: settings.reasoningEffort } : {}),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(incognito
            ? { incognito: true, memoryReadEnabled: false, memoryWriteEnabled: false, testSessionId: incognito.sessionId }
            : {}),
    };
}
