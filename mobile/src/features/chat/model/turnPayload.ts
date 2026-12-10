/**
 * The body of one direct-chat turn — POST /ai/chat/direct/stream. Mirrors the
 * payload agent-hub's useChatEngine builds; the field names are the contract.
 */

import type { WireAttachment } from './attachments';
import { incognitoAllowsTier } from './incognito';
import type { MediaPayload } from './mediaSettings';
import type { ComposerSettings, SendTurnPayload, SidePanelDocument } from './types';

export interface DirectTurnInput {
    text: string;
    attachments: WireAttachment[];
    conversationId: string | null;
    settings: ComposerSettings;
    history: SendTurnPayload['history'];
    /**
     * `history` is a truncation the server must apply — an edit, or a retry
     * of an answer it saved — so it is sent even for a saved conversation.
     */
    historyOverride?: boolean;
    memoryEnabled: boolean;
    activeSkillIds: readonly string[];
    /** The project the chat is filed in: the server reads the project's context with it. */
    projectId?: string | null;
    /** "Retry with a different model": this turn only, the composer's tier unchanged. */
    tierOverride?: string | null;
    /** The media generators' defaults, as the web's scopedStorage keys carry them. */
    media?: MediaPayload;
    /** Nothing is stored: no conversation id, the whole history every turn, no memory, no files. */
    incognito?: boolean;
    /** The composer's Image switch was on for this message. */
    createImage?: boolean;
    /** The Documents page or deck the chat was opened about. */
    sidePanelDocument?: SidePanelDocument | null;
}

/** What an incognito turn adds; the memory flags are false whatever the composer says. */
const INCOGNITO_FIELDS = { incognito: true, memoryReadEnabled: false, memoryWriteEnabled: false } as const;

/** The tier a turn runs on: a retry's own, else the composer's; Investigate is never offered to an incognito chat. */
function tierOf(input: DirectTurnInput): string {
    const tier = input.tierOverride || input.settings.modelTier;
    return input.incognito && !incognitoAllowsTier(tier) ? 'auto' : tier;
}

/** The project and document a turn rests on. An incognito chat has no workspace next to it. */
function workspaceFields(input: DirectTurnInput, incognito: boolean) {
    if (incognito) return {};
    return {
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.sidePanelDocument ? { sidePanelDocument: input.sidePanelDocument } : {}),
    };
}

export function directTurnPayload(input: DirectTurnInput): SendTurnPayload {
    const { settings } = input;
    const incognito = input.incognito === true;
    const conversationId = incognito ? null : input.conversationId;
    return {
        message: input.text,
        conversationId: conversationId ?? undefined,
        modelTier: tierOf(input),
        // Files would have to be stored to be read.
        attachments: incognito ? [] : input.attachments,
        // History rule, from agent-hub's useChatEngine: send it for a
        // brand-new conversation, or for an edit/retry. For a persisted one
        // otherwise the server reads conversation_messages, which is the
        // durable copy and avoids drift.
        // An incognito chat has no saved copy to read: it always carries its own.
        history: conversationId && !input.historyOverride ? undefined : input.history,
        webSearchEnabled: settings.webSearchEnabled,
        // A deeper way onto the internet: never on while web search is off.
        browseWebEnabled: settings.webSearchEnabled && settings.browseWebEnabled !== false,
        // Said out loud either way: off takes the image tool away from this turn.
        createImage: input.createImage === true,
        memoryWriteEnabled: input.memoryEnabled,
        // streamTurn.js destructures both: access-validated KB retrieval in
        // promptAssembly.js, and skill injection in the tool stack. Without
        // them a knowledge-base document could not be asked about anywhere.
        ...(settings.knowledgeBaseIds.length ? { knowledgeBaseIds: settings.knowledgeBaseIds } : {}),
        ...(input.activeSkillIds.length ? { activeSkillIds: [...input.activeSkillIds] } : {}),
        ...(settings.reasoningEffort ? { reasoningEffort: settings.reasoningEffort } : {}),
        ...workspaceFields(input, incognito),
        ...(input.media ?? {}),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(incognito ? INCOGNITO_FIELDS : {}),
    };
}
