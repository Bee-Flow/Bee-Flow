/**
 * "Continue" on the chat home: the chats you were last working in, one click
 * away. Shown only when there is something to continue, so a new member sees
 * just the composer and the starter chips.
 */
import { MessageSquare } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { directConversationsOptions } from '@/api/queries/hubData';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import { ListRow } from '@/ui/ListRow';
import type { ConversationRow } from '@/AgentHub/useConversationMeta';

/** Rows shown at most. */
const MAX_ROWS = 4;

/** The most recently changed chats, newest first, without project chats (they live in their project). */
export function continueRows(rows: readonly ConversationRow[], max = MAX_ROWS): ConversationRow[] {
    const stamp = (r: ConversationRow) => Date.parse(r.updated_at || r.created_at || '') || 0;
    return rows.filter(r => !r.project_id).sort((a, b) => stamp(b) - stamp(a)).slice(0, max);
}

export interface ContinueSectionProps {
    onOpenConversation: (id: string) => void;
}

export default function ContinueSection({ onOpenConversation }: ContinueSectionProps) {
    const { t, resolvedLocale } = useTranslation();
    const list = useQuery(directConversationsOptions());
    const rows = continueRows(list.data ?? []);
    if (rows.length === 0) return null;
    const when = (r: ConversationRow) => {
        const d = new Date(r.updated_at || r.created_at || '');
        return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(resolvedLocale, { day: 'numeric', month: 'short' });
    };
    return (
        <section aria-labelledby="chat-home-continue" className="w-full" data-testid="chat-home-continue">
            <h2 id="chat-home-continue" className={cx('mb-1 px-3 font-semibold text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('chat_state.home_continue', 'Continue')}
            </h2>
            <div className="flex flex-col">
                {rows.map(r => (
                    <ListRow
                        key={r.id}
                        icon={MessageSquare}
                        title={r.title || t('chat_state.untitled_chat', 'Untitled chat')}
                        meta={when(r) ? t('chat_state.continue_meta', 'Chat · {when}', { when: when(r) }) : t('chat_state.continue_kind', 'Chat')}
                        onOpen={() => onOpenConversation(r.id)}
                    />
                ))}
            </div>
        </section>
    );
}
