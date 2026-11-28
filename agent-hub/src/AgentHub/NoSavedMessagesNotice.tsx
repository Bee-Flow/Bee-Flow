import { useTranslation } from '@/hooks/useTranslation';

/**
 * A stored chat that opens without messages: its answer failed before anything was saved (GUI review R3).
 * Said above the chat home, so the person knows why it looks new and can ask again below.
 */
export default function NoSavedMessagesNotice() {
    const { t } = useTranslation();
    return (
        <p role="status" className="mx-auto mb-2 max-w-xl rounded-lg bg-[var(--bg-tertiary)] px-4 py-3 text-sm text-[var(--text-secondary)]" data-testid="direct-chat-no-messages">
            {t('chat_state.opened_without_messages', 'This chat has no saved messages. The answer may have failed before anything was stored. Send your question again below.')}
        </p>
    );
}
