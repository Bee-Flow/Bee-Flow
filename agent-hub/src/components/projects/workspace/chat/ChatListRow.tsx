// One row of the Chats tab. Every row says which of the two kinds it is: a
// "Team chat" (members read and write; Bee answers when asked) or "Private
// with Bee" (only I see it; it uses what the project knows). A team chat shows
// its last message and how many are unread; a chat of mine has a menu to make
// it a team chat or private again.

import { Loader2, Lock, Users } from 'lucide-react';
import { hasUnread } from '@/api/queries/projectChats';
import useRelativeTime from '@/hooks/useRelativeTime';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { displayChatTitle } from '@/utils/chatTitle';
import { noticeExcerpt } from './SystemNotice';
import { isTeamItem, type ChatRowContext } from './chatRowModel';
import ChatRowMenu from './ChatRowMenu';
import { plainExcerpt } from './plainExcerpt';
import type { ChatListItem } from './useChatList';

/** "Team chat · 3 people" or "Private with Bee": the same two words the filter uses. */
function kindLine(item: ChatListItem, peopleCount: number, t: TranslateFn): string {
    if (!isTeamItem(item)) return t('project_work.chats.kind_private', 'Private with Bee');
    if (peopleCount < 2) return t('project_work.chats.kind_team', 'Team chat');
    return t('project_work.chats.kind_team_people', 'Team chat · {count} people', { count: peopleCount });
}

function subline(item: ChatListItem, ctx: ChatRowContext, t: TranslateFn): string {
    if (item.kind === 'team') {
        const last = item.chat.lastMessage;
        if (!last) return t('project_chat.no_messages_yet', 'No messages yet');
        if (last.authorKind === 'system') return noticeExcerpt(last.notice, t);
        const who = last.authorKind === 'assistant'
            ? t('project_chat.ai_assistant', 'Bee')
            : (ctx.nameOf(last.authorUserId) || t('project_chat.someone', 'A member'));
        return `${who}: ${plainExcerpt(last.excerpt)}`;
    }
    if (!item.shared) return t('project_work.chats.private_hint', 'Only you see this chat. It uses what the project knows.');
    if (item.mine) return t('project_work.chats.made_team_by_you', 'You made this a team chat: every member can read it.');
    return t('project_work.chats.made_team_by', '{name} made this a team chat.', { name: ctx.nameOf(item.ownerId) || t('project_chat.someone', 'A member') });
}

function Unread({ item }: { item: ChatListItem }) {
    const { t } = useTranslation();
    if (item.kind !== 'team' || !hasUnread(item.chat)) return null;
    const count = typeof item.chat.unread === 'number' ? item.chat.unread : 0;
    return (
        <span className={cx('inline-grid min-w-5 place-items-center rounded-full bg-[var(--ui-primary)] px-1.5 font-semibold tabular-nums text-[var(--ui-on-primary)]', TEXT_XS)}
            data-testid="chat-row-unread" aria-label={t('project_chat.unread', 'Unread messages')}>
            {count > 0 ? count : '•'}
        </span>
    );
}

export default function ChatListRow({ item, answering, ctx }: { item: ChatListItem; answering: boolean; ctx: ChatRowContext }) {
    const { t } = useTranslation();
    const ago = useRelativeTime();
    const team = isTeamItem(item);
    const Icon = team ? Users : Lock;
    const title = item.kind === 'team' ? item.title || t('project_chat.untitled_team_chat', 'Team chat') : displayChatTitle(item.title, t);
    const unread = item.kind === 'team' && hasUnread(item.chat);
    return (
        <li className="flex items-center gap-1 border-b border-[var(--ui-border)] pr-1 last:border-b-0 hover:bg-[var(--ui-bg-subtle)]" data-kind={team ? 'team' : 'private'}>
            <button type="button" onClick={() => ctx.onOpen(item)} data-testid={`chat-row-${item.id}`}
                className={cx('flex min-w-0 flex-1 items-start gap-3 rounded-[var(--ui-radius-md)] px-3 py-2.5 text-left', FOCUS_RING)}>
                <Icon className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-baseline gap-3">
                        <span className={cx('min-w-0 flex-1 truncate text-[var(--ui-text)]', TEXT_MD, unread ? 'font-semibold' : 'font-medium')}>{title}</span>
                        <span className={cx('shrink-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="chat-row-kind">{kindLine(item, ctx.peopleCount, t)}</span>
                        {item.at && <span className={cx('shrink-0 whitespace-nowrap text-right text-[var(--ui-text-muted)]', TEXT_SM)}>{ago(item.at)}</span>}
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-3">
                        <span className={cx('min-w-0 flex-1 truncate text-[var(--ui-text-muted)]', TEXT_SM)}>{subline(item, ctx, t)}</span>
                        {answering && (
                            <span className={cx('inline-flex shrink-0 items-center gap-1 text-[var(--ui-text-muted)]', TEXT_XS)} data-testid="chat-row-answering">
                                <Loader2 className="size-3 animate-spin" aria-hidden="true" />{t('project_chat.ai_answering', 'Bee is answering…')}
                            </span>
                        )}
                        <Unread item={item} />
                    </span>
                </span>
            </button>
            <ChatRowMenu item={item} ctx={ctx} />
        </li>
    );
}
