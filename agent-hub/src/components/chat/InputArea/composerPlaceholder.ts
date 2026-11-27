import type { TranslateFn } from '@/hooks/useTranslation';

interface PlaceholderInput {
    t: TranslateFn;
    inThread: boolean;
    /** The call site's own wording (a notebook: "Ask about your sources"). */
    placeholder: string | null;
    directMode: boolean;
    /** The chat has messages: the next one is a follow-up. */
    started: boolean;
    agentName?: string;
}

/**
 * The words in the empty box. A thread reply wins over the call site's own
 * wording: that banner and this box describe the same send. A direct chat asks
 * Bee; a conversation already under way asks for a follow-up.
 */
export function composerPlaceholderOf({ t, inThread, placeholder, directMode, started, agentName }: PlaceholderInput): string {
    if (inThread) return t('chat.composer.placeholder_thread', 'Reply to thread...');
    if (placeholder) return placeholder;
    if (!directMode) return t('chat.composer.placeholder_agent', 'Message {name}...', { name: agentName || t('chat.composer.agent_fallback', 'Agent') });
    return started
        ? t('chat_state.placeholder_follow_up', 'Ask a follow-up...')
        : t('chat_state.placeholder_home', 'Ask Bee anything...');
}
