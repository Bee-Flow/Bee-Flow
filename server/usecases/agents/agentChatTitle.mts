/**
 * agentChatTitle.mts: the title an agent conversation has after a turn
 * (POST /agents/:id/chat/stream, routes/agents/chat.js).
 *
 * A model title when one can be made: once there is an exchange and nobody
 * named the chat yet, and again at 6, 10 and 20 messages. When no model title
 * comes (no model, a failed call, the titler's own "New Chat") a chat that is
 * still unnamed gets the person's own first message as its title, as a direct
 * chat does (core/conversation/firstMessageTitle.mts): a list of "New Chat"
 * rows tells nobody anything. That title stays replaceable, so a later turn
 * may still turn it into a model title; a title somebody chose is not.
 *
 * What the title is made of:
 *   - the stored conversation as it is read for display: the Privacy Shield's
 *     tokens put back, and nothing a redaction removed;
 *   - a message a guardrail redacted or removed never names the chat, not on
 *     its own turn and not on a later one;
 *   - the title model is sent the conversation's tokens, never the real
 *     values (core/dlp/titleShield.mts); when they cannot be read, no model is
 *     asked.
 * The store seals the title (stores/agent/conversationTitle.js), so only its
 * length is logged here.
 *
 * The caller hands in the store and the title model: it returns the title it
 * stored, or null, and the route tells the client (`title_generated`).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

const { isPlaceholderTitle, titleFromFirstMessage } = nodeRequire('../../core/conversation/firstMessageTitle.mts') as typeof import('../../core/conversation/firstMessageTitle.mts');
const log = nodeRequire('../../telemetry/log.js') as { info: (...args: unknown[]) => void; error: (...args: unknown[]) => void };

/** A model title is asked for again when the conversation reaches one of these lengths. */
const REFRESH_AT: readonly number[] = [6, 10, 20];

export interface StoredMessage {
    role?: unknown;
    content?: unknown;
    isRedacted?: unknown;
}

export interface TitledConversation {
    title?: unknown;
    messages?: StoredMessage[] | null;
}

export interface TitledTurn {
    /** The conversation as read after the turn, for display; null when it is gone. */
    conv: TitledConversation | null | undefined;
    result: { conversationId: string; conversationLength: number; guardrailViolation?: unknown; userMessageRedacted?: unknown };
    orgId: string | null;
    userId: string | null;
}

export interface AgentTitleDeps {
    updateConversationTitle: (conversationId: string, title: string) => Promise<unknown>;
    generateChatTitle: (text: string, modelOverride: null, orgId: string | null, userId: string | null) => Promise<unknown>;
    shieldTitleContext: (conversationId: string, text: string) => Promise<{ text: string; restore: (title: string) => string }>;
}

/** The words of a stored message: its text, or its text parts. */
function textOf(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content
        .map((part: unknown) => {
            const p = part as { type?: unknown; text?: unknown } | null;
            return p && typeof p === 'object' && p.type === 'text' && typeof p.text === 'string' ? p.text : '';
        })
        .filter(Boolean)
        .join(' ');
}

function userRows(messages: StoredMessage[] | null | undefined): StoredMessage[] {
    return Array.isArray(messages) ? messages.filter((m) => m && m.role === 'user') : [];
}

/**
 * The title from the first user message that is stored as the person wrote it
 * and has words; null when there is none.
 */
export function firstMessageTitleOf(messages: StoredMessage[] | null | undefined): string | null {
    for (const row of userRows(messages)) {
        if (row.isRedacted) continue;
        const title = titleFromFirstMessage(textOf(row.content));
        if (title) return title;
    }
    return null;
}

/** A title from the title model for this conversation, or null when it gave none. */
async function modelTitle({ conv, result, orgId, userId }: TitledTurn & { conv: TitledConversation }, deps: AgentTitleDeps): Promise<string | null> {
    const context = userRows(conv.messages).map((m) => textOf(m.content)).filter(Boolean).join(' | ');
    // Shape only: the context is the user's messages, the title is generated from them.
    log.info(`[Title Gen] Triggering title generation (${context.length} chars of context)`);
    try {
        const shielded = await deps.shieldTitleContext(result.conversationId, context);
        const generated = await deps.generateChatTitle(shielded.text, null, orgId, userId);
        if (typeof generated !== 'string') return null;
        const title = shielded.restore(generated);
        log.info(`[Title Gen] Generated title (${String(title || '').length} chars)`);
        return typeof title === 'string' && !isPlaceholderTitle(title) ? title : null;
    } catch (err) {
        log.error('[Title Gen] Error:', err);
        return null;
    }
}

/**
 * Name the conversation after this turn when it should be named, and return
 * the title that was stored (null: the title is as it was).
 */
export async function titleAgentConversation(turn: TitledTurn, deps: AgentTitleDeps): Promise<string | null> {
    const { conv, result } = turn;
    // A turn a guardrail blocked or redacted does not name the chat.
    if (!conv || result.guardrailViolation || result.userMessageRedacted) return null;

    const fromFirstMessage = firstMessageTitleOf(conv.messages);
    const unnamed = isPlaceholderTitle(conv.title);
    // Nobody chose it: the placeholder, or the title taken from the first message.
    const replaceable = unnamed || (fromFirstMessage !== null && typeof conv.title === 'string' && conv.title.trim() === fromFirstMessage);
    const wantsModelTitle = (replaceable && result.conversationLength >= 2) || REFRESH_AT.includes(result.conversationLength);
    log.info('[Title Gen] Conv length:', result.conversationLength, 'modelTitle:', wantsModelTitle, 'unnamed:', unnamed);

    let title = wantsModelTitle ? await modelTitle({ ...turn, conv }, deps) : null;
    if (!title && unnamed) title = fromFirstMessage;
    if (!title) return null;
    try {
        await deps.updateConversationTitle(result.conversationId, title);
    } catch (err) {
        log.error('[Title Gen] Could not store the title:', (err as Error)?.message);
        return null;
    }
    log.info('[Title Gen] Updated conversation:', result.conversationId);
    return title;
}
