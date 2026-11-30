import type { SourceStatus } from './chatSources';
import type { TranslateFn } from '@/hooks/useTranslation';

/** The short word on a source chip. */
export function statusWord(t: TranslateFn, status: SourceStatus): string {
    switch (status) {
        case 'reading': return t('chat_state.source_reading', 'Reading…');
        case 'partial': return t('chat_state.source_partial', 'Partly used');
        case 'failed': return t('chat_state.source_failed', "Couldn't be read");
        case 'lost': return t('chat_state.source_lost', 'No longer available');
        default: return t('chat_state.source_ready', 'Ready');
    }
}

/** What the state means, in one sentence: the Sources drawer says it under the name. */
export function statusExplained(t: TranslateFn, status: SourceStatus): string {
    switch (status) {
        case 'reading': return t('chat_state.source_reading_explained', 'Bee is reading this file.');
        case 'partial': return t('chat_state.source_partial_explained', 'Only part of this file is used: it is very long, or only its pictures could be seen.');
        case 'failed': return t('chat_state.source_failed_explained', "Bee couldn't read this file when it was added.");
        case 'lost': return t('chat_state.source_lost_explained', 'This file can no longer be used in this chat. Add it again to use it.');
        default: return t('chat_state.source_ready_explained', 'Bee can use this file for every answer in this chat.');
    }
}

/** The dot colour of a state, on the theme variables. */
export const STATUS_DOT: Record<SourceStatus, string> = {
    reading: 'bg-[var(--ui-accent)] motion-safe:animate-pulse',
    ready: 'bg-[var(--ui-success)]',
    partial: 'bg-[var(--ui-warning)]',
    failed: 'bg-[var(--ui-danger)]',
    lost: 'bg-[var(--ui-danger)]',
};
