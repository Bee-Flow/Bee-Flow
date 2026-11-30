import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * A chat's title as a list shows it.
 *
 * The server names a new chat after its first message the moment it is sent
 * (server/core/conversation/firstMessageTitle.mts). Older chats, and a chat
 * whose first message had no words, still carry the store's English
 * placeholder "New Chat": that is not a title, and in a Dutch interface it was
 * an English word in every other row. Those rows read "Untitled chat" in the
 * member's language instead.
 */
const PLACEHOLDER = 'new chat';

/** True for a title nobody gave: empty, or the store's placeholder. */
export function isPlaceholderChatTitle(title: unknown): boolean {
    if (typeof title !== 'string') return true;
    const trimmed = title.trim().toLowerCase();
    return trimmed === '' || trimmed === PLACEHOLDER;
}

/** The title to show for a chat, translated when it has none of its own. */
export function displayChatTitle(title: unknown, t: TranslateFn): string {
    return isPlaceholderChatTitle(title) ? t('sidebar.untitled_chat', 'Untitled chat') : String(title).trim();
}
