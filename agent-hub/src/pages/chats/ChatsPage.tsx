import { useMemo, useState } from 'react';
import { MessageSquare, MessagesSquare, PenLine, Pin, PinOff, Trash2, Users } from 'lucide-react';
import type { Project } from '@/api/queries/projects';
import DeleteConversationDialog from '@/components/shell/sidebar/DeleteConversationDialog';
import { groupConversationsByDate, type DeleteResult, type SidebarAgent, type SidebarConversation } from '@/components/shell/sidebar/sidebarConversations';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { ListRow } from '@/ui/ListRow';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { displayChatTitle } from '@/utils/chatTitle';

/** A chat as the Chats place lists it. */
export type ChatRow = SidebarConversation & { title?: string | null; shared_scope?: string | null };

export interface ChatsPageProps {
    /** Every chat of this person, private and in projects. */
    chats: ChatRow[];
    agents: SidebarAgent[];
    projects: Project[];
    onOpen: (chat: ChatRow) => unknown;
    onDelete: (chat: ChatRow) => DeleteResult;
    onPin?: ((chat: ChatRow) => unknown) | null;
    onNewChat: () => void;
}

type Scope = 'all' | 'private' | 'projects';

/** Where a chat lives, in words: "Private", or its project's name. */
function homeOf(chat: ChatRow, projects: readonly Project[], t: TranslateFn): string {
    if (!chat.project_id) return t('shell.chats.private', 'Private');
    return projects.find(p => p.id === chat.project_id)?.name || t('shell.chats.in_project', 'In a project');
}

/** The chats that match the filter text and the chosen scope. */
export function filterChats(chats: readonly ChatRow[], text: string, scope: Scope, t: TranslateFn): ChatRow[] {
    const needle = text.trim().toLocaleLowerCase();
    return chats.filter((c) => {
        if (scope === 'private' && c.project_id) return false;
        if (scope === 'projects' && !c.project_id) return false;
        return !needle || displayChatTitle(c.title, t).toLocaleLowerCase().includes(needle);
    });
}

/** The one toolbar row: the filter field and the scope chips. */
function ChatsToolbar({ text, onText, scope, onScope }: { text: string; onText: (v: string) => void; scope: Scope; onScope: (s: Scope) => void }) {
    const { t } = useTranslation();
    return (
        <>
            <label className="sr-only" htmlFor="chats-filter">{t('shell.chats.filter', 'Filter chats')}</label>
            <input
                id="chats-filter"
                type="search"
                value={text}
                onChange={(e) => onText(e.target.value)}
                placeholder={t('shell.chats.filter', 'Filter chats')}
                className={cx('h-[var(--ui-height-control)] w-full min-w-0 flex-1 rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)] sm:max-w-[320px]', TEXT_MD, FOCUS_RING)}
                data-testid="chats-filter"
            />
            <div role="group" aria-label={t('shell.chats.scope', 'Show')} className="flex flex-wrap gap-2">
                <FilterChip label={t('shell.chats.scope_all', 'All')} selected={scope === 'all'} onChange={() => onScope('all')} />
                <FilterChip label={t('shell.chats.private', 'Private')} selected={scope === 'private'} onChange={(on) => onScope(on ? 'private' : 'all')} />
                <FilterChip label={t('shell.chats.scope_projects', 'In projects')} selected={scope === 'projects'} onChange={(on) => onScope(on ? 'projects' : 'all')} />
            </div>
        </>
    );
}

/**
 * Chats (proposal 3.1): a Library of every chat with Bee and with agents,
 * private and in projects, grouped by date, with a filter. The sidebar lists
 * only the eight most recent; "All chats" there opens this page.
 */
export default function ChatsPage({ chats, agents, projects, onOpen, onDelete, onPin, onNewChat }: ChatsPageProps) {
    const { t } = useTranslation();
    const fmt = useLocaleFormat();
    const [text, setText] = useState('');
    const [scope, setScope] = useState<Scope>('all');
    const [deleting, setDeleting] = useState<ChatRow | null>(null);
    const shown = useMemo(() => filterChats(chats, text, scope, t), [chats, text, scope, t]);
    const groups = groupConversationsByDate(shown, t);
    const header = (
        <PageHeader
            title={t('shell.places.chats', 'Chats')}
            primary={chats.length > 0 ? <Button variant="primary" icon={PenLine} onClick={onNewChat} data-testid="chats-new-chat">{t('shell.new_chat', 'New chat')}</Button> : null}
        />
    );
    const meta = (c: ChatRow) => {
        const agent = c._source !== 'direct' && c.agent_id ? agents.find(a => a.id === c.agent_id)?.name || (c.agent_name as string | undefined) : null;
        return [homeOf(c, projects, t), agent, fmt.relative(c.updated_at || c.created_at)].filter(Boolean).join(' · ');
    };
    const menuFor = (c: ChatRow) => (
        <Menu
            label={t('shell.chats.more', 'More for {title}', { title: displayChatTitle(c.title, t) })}
            items={[
                ...(onPin ? [{ id: 'pin', label: c.pinned ? t('shell.chats.unpin', 'Unpin') : t('shell.chats.pin', 'Pin'), icon: c.pinned ? PinOff : Pin, onSelect: () => { onPin(c); } }] : []),
                { id: 'delete', label: t('shell.chats.delete', 'Delete'), icon: Trash2, danger: true, onSelect: () => setDeleting(c) },
            ]}
        />
    );
    return (
        <LibraryPage
            header={header}
            className="h-full"
            toolbar={chats.length > 0 ? <ChatsToolbar text={text} onText={setText} scope={scope} onScope={setScope} /> : null}
        >
            <div data-testid="chats-page">
                {chats.length === 0 && (
                    <EmptyState
                        icon={MessagesSquare}
                        message={t('shell.chats.empty', 'Your chats with Bee are kept here, private ones and those in your projects.')}
                        action={<Button variant="primary" icon={PenLine} onClick={onNewChat}>{t('shell.new_chat', 'New chat')}</Button>}
                    />
                )}
                {chats.length > 0 && shown.length === 0 && (
                    <p className={cx('m-0 py-8 text-center text-[var(--ui-text-muted)]', TEXT_MD)}>{t('shell.chats.no_match', 'No chats match this filter.')}</p>
                )}
                {groups.map(group => (
                    <section key={group.label} aria-label={group.label} className="mb-6">
                        <h2 className="m-0 mb-1 px-3 text-[length:var(--ui-text-md)] font-semibold text-[var(--ui-text)]">{group.label}</h2>
                        {group.items.map(c => {
                            const row = c as ChatRow;
                            return (
                                <ListRow
                                    key={row.id}
                                    icon={row.project_id ? Users : MessageSquare}
                                    title={displayChatTitle(row.title, t)}
                                    meta={meta(row)}
                                    onOpen={() => { onOpen(row); }}
                                    menu={menuFor(row)}
                                />
                            );
                        })}
                    </section>
                ))}
            </div>
            {deleting && (
                <DeleteConversationDialog
                    open
                    conversationId={deleting.id}
                    onCancel={() => setDeleting(null)}
                    onDelete={async () => {
                        const result = await onDelete(deleting);
                        if (result !== false) setDeleting(null);
                        return result;
                    }}
                />
            )}
        </LibraryPage>
    );
}
