// The Chats tab of a project (redesign 5.7.7): every conversation of the
// project in one list. There are two kinds and every row names its own: a
// "Team chat" (members read and write; Bee answers when asked) and "Private
// with Bee" (only I see it; it uses what the project knows). The filter uses
// the same two words, and "New chat" offers exactly those two kinds plus
// moving one of my chats here. With `sub` set (a team chat id) the tab shows
// that chat instead.

import { Lock, MessagesSquare, MoveRight, Plus, RotateCcw, Users } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { hasUnread, useCreateProjectChat } from '@/api/queries/projectChats';
import { useShareThread } from '@/api/queries/projects';
import { toast } from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import { useTranslation } from '@/hooks/useTranslation';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { Menu } from '@/ui/Menu';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import { projectErrorText } from '../projectErrorText';
import { THREAD_SEP } from '../tasks/taskLinks';
import { useTaskDialog } from '../tasks/useTaskDialog';
import { useItemPin } from '../../frame/useItemPin';
import { canEditProject, type ChatsTabProps } from '../types';
import { GhostButton, LoadingRow, Notice } from '../workspaceUi';
import ChatListRow, { isTeamItem, type ChatRowContext } from './ChatListRow';
import { useChatPeople } from './chatPeople';
import { MoveChatHereDialog, PrivateChatDialog } from './NewChatDialogs';
import ProjectTeamChat from './ProjectTeamChat';
import { useChatList, type ChatListItem } from './useChatList';
import { useAnsweringIds } from './useTeamChatLive';

type ListSources = ReturnType<typeof useChatList>['sources'];
type ChatFilter = 'all' | 'unread' | 'team' | 'private' | 'archived';
type NewChat = 'private' | 'move' | null;

/** Making a chat a team chat, or private again: both say what changes for the members first. */
function useShareFlow(projectId: string, projectName: string) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const { mutate } = useShareThread(projectId);
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const onShare = useCallback(async (item: ChatListItem, share: boolean) => {
        if (item.kind !== 'ai') return;
        const ok = await confirm(share ? {
            title: t('project_work.chats.make_team_title', 'Make this a team chat?'),
            description: t('project_work.chats.make_team_body', 'Every member of {project} can then read the whole chat, from its first message, and editors can continue it.', { project: projectName }),
            confirmLabel: t('project_work.chats.make_team', 'Make team chat'),
            cancelLabel: t('project_chat.cancel', 'Cancel'),
        } : {
            title: t('project_work.chats.make_private_title', 'Make this chat private?'),
            description: t('project_work.chats.make_private_body', 'Members will no longer see this chat. It becomes private to you, and still uses what the project knows.'),
            confirmLabel: t('project_work.chats.make_private', 'Make private'),
            cancelLabel: t('project_chat.cancel', 'Cancel'),
        });
        if (!ok) return;
        const { key: rowKey } = item;
        setBusyKey(rowKey);
        mutate({ conversationId: item.id, type: item.type, share }, {
            onError: failure => toast.error(projectErrorText(t, failure)),
            onSettled: () => setBusyKey(null),
        });
    }, [confirm, mutate, projectName, t]);
    return { onShare, busyKey, confirmDialog };
}

function SourceErrors({ sources }: { sources: ListSources }) {
    const { t } = useTranslation();
    const failed: Array<{ id: string; text: string; retry: () => void }> = [];
    if (sources.team.isError) failed.push({ id: 'team', text: t('project_chat.team_failed', 'Could not load the team chats.'), retry: () => sources.team.refetch() });
    if (sources.threads.isError) failed.push({ id: 'threads', text: t('project_work.chats.shared_failed', 'Could not load the chats members made team chats.'), retry: () => sources.threads.refetch() });
    if (sources.mine.isError) failed.push({ id: 'mine', text: t('project_chat.mine_failed', 'Could not load your own chats in this project.'), retry: () => sources.mine.refetch() });
    if (!failed.length) return null;
    return (
        <div className="space-y-2">
            {failed.map(f => (
                <Notice key={f.id} tone="error" role="alert" testId={`chats-error-${f.id}`}
                    action={<GhostButton onClick={f.retry}><RotateCcw className="w-3 h-3" aria-hidden="true" />{t('project_chat.retry', 'Try again')}</GhostButton>}>
                    {f.text}
                </Notice>
            ))}
        </div>
    );
}

/** The rows a filter and the filter field leave. */
function visibleChats(items: ChatListItem[], filter: ChatFilter, search = ''): ChatListItem[] {
    const needle = search.trim().toLocaleLowerCase();
    const matches = (item: ChatListItem) => !needle
        || `${item.title} ${item.kind === 'team' ? item.chat.lastMessage?.excerpt || '' : ''}`.toLocaleLowerCase().includes(needle);
    const kept = (item: ChatListItem) => {
        if (filter === 'unread') return item.kind === 'team' && hasUnread(item.chat);
        if (filter === 'team') return isTeamItem(item);
        if (filter === 'private') return !isTeamItem(item);
        return true;
    };
    return items.filter(item => matches(item) && kept(item));
}

/** One filter at a time: All, Unread, the two kinds, and the archived chats. */
function Filters({ filter, onChange }: { filter: ChatFilter; onChange: (next: ChatFilter) => void }) {
    const { t } = useTranslation();
    const options: [ChatFilter, string][] = [
        ['all', t('project_chat.filter_all', 'All')],
        ['unread', t('project_chat.filter_unread', 'Unread')],
        ['team', t('project_work.chats.filter_team', 'Team')],
        ['private', t('project_chat.private', 'Private')],
        ['archived', t('project_chat.archived', 'Archived')],
    ];
    return (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('project_chat.filter_label', 'Show')}>
            {options.map(([id, label]) => <FilterChip key={id} label={label} selected={filter === id} onChange={() => onChange(filter === id && id !== 'all' ? 'all' : id)} />)}
        </div>
    );
}

/** "New chat": the two kinds, and moving one of my own chats here. */
function NewChatMenu({ onTeam, onPick }: { onTeam: () => void; onPick: (choice: NewChat) => void }) {
    const { t } = useTranslation();
    return (
        <Menu label={t('project_chat.new_chat', 'New chat')} icon={Plus} button={{ variant: 'primary', size: 'sm' }} items={[
            { id: 'team', label: t('project_work.chats.new_team', 'With the team'), icon: Users, onSelect: onTeam },
            { id: 'private', label: t('project_work.chats.new_private', 'Just me and Bee'), icon: Lock, onSelect: () => onPick('private') },
            { id: 'move', label: t('project_work.chats.move_here', 'Move an existing chat here'), icon: MoveRight, onSelect: () => onPick('move') },
        ]} />
    );
}

function ChatRows({ items, ctx, answering, label }: { items: ChatListItem[]; ctx: ChatRowContext; answering: ReadonlySet<string>; label: string }) {
    return (
        <ul className="m-0 list-none overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-0" aria-label={label}>
            {items.map((item) => {
                const { key: rowKey } = item;
                return <ChatListRow key={rowKey} item={item} ctx={ctx} answering={answering.has(item.id)} />;
            })}
        </ul>
    );
}

/** The archived team chats. A list that failed to load says so and offers a retry: never "none". */
function ArchivedBody({ items, source, search, ctx, answering }: { items: ChatListItem[]; source: ListSources['archived']; search: string; ctx: ChatRowContext; answering: ReadonlySet<string> }) {
    const { t } = useTranslation();
    const shown = visibleChats(items, 'all', search);
    if (source.isPending) return <LoadingRow label={t('project_chat.loading', 'Loading chats…')} />;
    if (source.isError && !items.length) {
        return (
            <Notice tone="error" role="alert" testId="chats-error-archived"
                action={<GhostButton onClick={() => source.refetch()}><RotateCcw className="w-3 h-3" aria-hidden="true" />{t('project_chat.retry', 'Try again')}</GhostButton>}>
                {t('project_chat.archived_failed', 'Could not load the archived team chats.')}
            </Notice>
        );
    }
    if (!shown.length) return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_chat.no_archived', 'No archived team chats.')}</p>;
    return <ChatRows items={shown} ctx={ctx} answering={answering} label={t('project_chat.archived_list', 'Archived team chats')} />;
}

/** Loading, the rows, or an empty state that explains the two kinds: never "empty" when a source failed. */
function ChatsBody({ list, filter, search, canEdit, ctx, answering }: {
    list: ReturnType<typeof useChatList>; filter: ChatFilter; search: string; canEdit: boolean; ctx: ChatRowContext; answering: ReadonlySet<string>;
}) {
    const { t } = useTranslation();
    const visible = visibleChats(list.items, filter, search);
    if (visible.length) return <ChatRows items={visible} ctx={ctx} answering={answering} label={t('project_chat.title', 'Chats')} />;
    if (!list.settled) return <LoadingRow label={t('project_chat.loading', 'Loading chats…')} />;
    if (list.failed) return null;
    if (search || filter !== 'all') return <p className={cx('m-0 py-6 text-center text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_work.chats.no_matches', 'No chats match. Try another filter.')}</p>;
    return (
        <EmptyState icon={MessagesSquare}
            message={t('project_work.chats.empty', 'Talk things through with the team, or ask Bee something on your own. In a team chat, type @Bee to ask Bee.')}
            note={canEdit ? undefined : t('project_work.chats.empty_viewer', 'Only editors can start a chat.')} />
    );
}

function useRowContext(props: ChatsTabProps, canEdit: boolean, share: ReturnType<typeof useShareFlow>) {
    const people = useChatPeople(props.projectId, props.currentUser);
    const pin = useItemPin(props.projectId, props.role);
    const { onOpenSub, onOpenThread } = props;
    return useMemo<ChatRowContext>(() => ({
        nameOf: people.nameOf, peopleCount: people.people.length, canShare: canEdit, busyKey: share.busyKey, onShare: share.onShare, pin,
        onOpen: item => (item.kind === 'team' ? onOpenSub(item.id) : onOpenThread({ id: item.id, type: item.type, agentId: item.agentId })),
    }), [people.nameOf, people.people.length, canEdit, share.busyKey, share.onShare, pin, onOpenSub, onOpenThread]);
}

function ChatsOverview(props: ChatsTabProps) {
    const { t } = useTranslation();
    const { project, onOpenSub } = props;
    const canEdit = canEditProject(props.role);
    const [filter, setFilter] = useState<ChatFilter>('all');
    const [search, setSearch] = useState('');
    // The Add menu's "Private chat with Bee" lands here with the dialog open.
    const [newChat, setNewChat] = useState<NewChat>(() => (canEdit && props.intent === 'private' ? 'private' : null));
    const list = useChatList(props.projectId, props.currentUser?.id || null, filter === 'archived');
    const answering = useAnsweringIds();
    const share = useShareFlow(props.projectId, project.name);
    const ctx = useRowContext(props, canEdit, share);
    const create = useCreateProjectChat(props.projectId);
    // "With the team" opens a new team chat straight away: its first message is typed in the chat itself.
    const startTeamChat = () => {
        if (create.isPending) return;
        create.mutate({}, { onSuccess: ({ chat }) => onOpenSub(chat.id), onError: failure => toast.error(projectErrorText(t, failure)) });
    };
    return (
        <div className="flex flex-col gap-4" data-testid="project-chats-tab">
            <div className="flex flex-wrap items-center gap-2">
                <input type="search" value={search} onChange={event => setSearch(event.target.value)} aria-label={t('find.filter.chats', 'Filter chats')}
                    placeholder={t('project_work.chats.filter_placeholder', 'Filter chats…')}
                    className={cx('h-9 w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)] placeholder:text-[var(--ui-text-subtle)] sm:w-56', TEXT_SM, FOCUS_RING)} />
                <Filters filter={filter} onChange={setFilter} />
                <span className="flex-1" />
                {canEdit && <NewChatMenu onTeam={startTeamChat} onPick={setNewChat} />}
            </div>
            <SourceErrors sources={list.sources} />
            {filter === 'archived'
                ? <ArchivedBody items={list.archivedItems} source={list.sources.archived} search={search} ctx={ctx} answering={answering} />
                : <ChatsBody list={list} filter={filter} search={search} canEdit={canEdit} ctx={ctx} answering={answering} />}
            {newChat === 'private' && <PrivateChatDialog project={project} onStartChat={props.onStartChat} onClose={() => setNewChat(null)} />}
            {newChat === 'move' && <MoveChatHereDialog project={project} onClose={() => setNewChat(null)} />}
            {share.confirmDialog}
        </div>
    );
}

/** The route's sub-item: a chat id, or `chat_thread` to open a thread of it as well. */
function OpenTeamChat(props: ChatsTabProps & { sub: string }) {
    const [chatId, threadId] = props.sub.split(THREAD_SEP);
    const tasks = useTaskDialog(props);
    // Keyed by chat: moving to another chat starts clean (draft, reply, read marker).
    return (
        <>
            <ProjectTeamChat key={props.sub} projectId={props.projectId} project={props.project} role={props.role} currentUser={props.currentUser}
                chatId={chatId} initialThreadId={threadId || null} onBack={() => props.onOpenSub(null)} onNavigate={props.onNavigate}
                onOpenProject={() => props.onOpenTab?.('overview')}
                onOpenItem={(ref) => props.onOpenTab?.(ref.kind === 'task' ? 'tasks' : ref.kind === 'notebook' ? 'notebooks' : ref.kind === 'meeting' ? 'meetings' : 'documents', ref.id)}
                onCreateTask={(links, title, description) => tasks.openNew(links, title, description)} />
            {tasks.dialog}
        </>
    );
}

export default function ProjectChatsTab(props: ChatsTabProps) {
    if (props.sub) return <OpenTeamChat {...props} sub={props.sub} />;
    return <ChatsOverview {...props} />;
}
