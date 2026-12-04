/**
 * A chat's title as a person reads it outside the chat list (the Documents overview, a file's "From chat …" line).
 * A chat nobody named carries the store's English placeholder ("New Chat", ./firstMessageTitle.mts), which the
 * conversation code relies on to know it may still name it; a person reads "new chat" in their own language instead.
 *
 *   shownChatTitle(title, locale, deps?)   the title, or "new chat" in that language for a placeholder
 */
import { createRequire } from 'node:module';
import { isPlaceholderTitle } from './firstMessageTitle.mts';

const nodeRequire = createRequire(import.meta.url);

export interface ShownTitleDeps { getStrings?: (locale: string) => Promise<Record<string, string>> }

export async function shownChatTitle(title: unknown, locale: string, deps: ShownTitleDeps = {}): Promise<string> {
    if (!isPlaceholderTitle(title)) return String(title).trim();
    const { translate } = nodeRequire('../../i18n/translate.js') as { translate: (l: string, k: string, v?: Record<string, unknown>, d?: ShownTitleDeps) => Promise<string> };
    return translate(locale, 'chat_titles.new_chat', {}, deps);
}
