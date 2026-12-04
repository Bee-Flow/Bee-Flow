// The page header of an open team chat (redesign 5.7.7). Inside the project
// frame it takes the place of the project's own header and tabs, so there is
// one way back: the breadcrumb (Projects / the project / Chats / this chat).
// Next to the title the home chip says who reads along ("Team chat · 3"), and
// the three-dot menu holds Rename, "Bee answers…", making a task of the chat,
// Archive and Delete. Viewers see the chip and the search, not the menu.

import { Archive, ArchiveRestore, CheckSquare, PencilLine, Search, Sparkles, Trash2 } from 'lucide-react';
import { useContext, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Project, ProjectRole } from '@/api/queries/projects';
import { useDeleteProjectChat, useUpdateProjectChat, type TeamChat, type TeamChatPatch } from '@/api/queries/projectChats';
import { toast } from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import { useTranslation } from '@/hooks/useTranslation';
import { Dialog } from '@/ui/Dialog';
import { HomeChip } from '@/ui/HomeChip';
import { IconButton } from '@/ui/IconButton';
import { Menu } from '@/ui/Menu';
import { PageHeader } from '@/ui/PageHeader';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';
import { FrameItemHeaderSlot } from '../frameContext';
import type { AgentSummary } from '../homeQueries';
import ItemViewers from '../ItemViewers';
import { projectErrorText } from '../projectErrorText';
import BeeAnswersDialog from './BeeAnswersDialog';

export interface TeamChatHeaderProps {
    projectId: string;
    project?: Project;
    chat: TeamChat;
    role: ProjectRole;
    currentUserId: string | null;
    agents: AgentSummary[];
    /** How many people are in the project: the chip's number. */
    peopleCount: number;
    /** Back to the Chats list (the "Chats" crumb). */
    onBack: () => void;
    /** The project's Overview (the project's crumb). */
    onOpenProject?: () => void;
    /** The Projects place (the first crumb). */
    onOpenProjects?: () => void;
    onDeleted: () => void;
    /** Make a task about this chat. */
    onCreateTask?: () => void;
    /** Opens and closes the search row under the header. */
    onToggleSearch?: () => void;
    searchOpen?: boolean;
    /** "Bee answers…" is open (the composer's Tools menu opens it too). */
    beeAnswersOpen: boolean;
    onBeeAnswers: (open: boolean) => void;
}

export function RenameDialog({ title, onSave, onClose }: { title: string; onSave: (title: string) => void; onClose: () => void }) {
    const { t } = useTranslation();
    const id = useId();
    const [value, setValue] = useState(title);
    const save = () => { onSave(value.trim().slice(0, 200)); onClose(); };
    return (
        <Dialog open onClose={onClose} title={t('project_work.chats.rename_title', 'Rename this chat')}
            primary={{ label: t('ui_kit.save', 'Save'), onClick: save, disabled: !value.trim() }}>
            <label htmlFor={id} className="sr-only">{t('project_work.chats.rename_label', 'Name')}</label>
            <input id={id} value={value} maxLength={200} onChange={event => setValue(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && value.trim()) { event.preventDefault(); save(); } }}
                className={cx('block h-10 w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-border-strong)] bg-[var(--ui-bg-surface)] px-3 text-[var(--ui-text)]', TEXT_MD, FOCUS_RING)} />
        </Dialog>
    );
}

function useHeaderActions({ projectId, chat, onDeleted }: Pick<TeamChatHeaderProps, 'projectId' | 'chat' | 'onDeleted'>) {
    const { t } = useTranslation();
    const update = useUpdateProjectChat(projectId, chat.id);
    const remove = useDeleteProjectChat(projectId);
    const { confirm, confirmDialog } = useConfirm();
    const patch = (body: TeamChatPatch) => update.mutate(body, { onError: failure => toast.error(projectErrorText(t, failure)) });
    const onDelete = async () => {
        const ok = await confirm({
            title: t('project_chat.delete_chat_title', 'Delete this team chat?'),
            description: t('project_chat.delete_chat_body', 'All its messages are deleted for everyone in the project. This cannot be undone.'),
            confirmLabel: t('project_chat.delete', 'Delete'),
            cancelLabel: t('project_chat.cancel', 'Cancel'),
            destructive: true,
        });
        if (ok) remove.mutate(chat.id, { onSuccess: onDeleted, onError: failure => toast.error(projectErrorText(t, failure)) });
    };
    return { patch, onDelete, confirmDialog };
}

/** The chip next to the title: "Team chat · 3", the people who read along. */
function teamChatChip(t: ReturnType<typeof useTranslation>['t'], peopleCount: number): string {
    return t('project_work.chats.chip_team', 'Team chat · {count}', { count: peopleCount });
}

/** The three-dot menu: Rename, "Bee answers…", a task of the chat, Archive and Delete, each for who may. */
function useChatMenu(props: TeamChatHeaderProps, canEdit: boolean, onRename: () => void, actions: ReturnType<typeof useHeaderActions>) {
    const { t } = useTranslation();
    const { chat, role, currentUserId, onCreateTask } = props;
    // Deleting needs editor rights; then the creator may, and the owner always.
    const canDelete = role === 'owner' || (canEdit && !!currentUserId && chat.createdBy === currentUserId);
    const archive = chat.archived
        ? { id: 'archive', label: t('project_chat.unarchive', 'Restore from archive'), icon: ArchiveRestore, onSelect: () => actions.patch({ archived: false }) }
        : { id: 'archive', label: t('project_chat.archive', 'Archive'), icon: Archive, onSelect: () => actions.patch({ archived: true }) };
    const forEditors = canEdit ? [
        ...(onCreateTask ? [{ id: 'task', label: t('project_tasks.from_chat', 'Make a task from this chat'), icon: CheckSquare, onSelect: onCreateTask }] : []),
        archive,
    ] : [];
    return [
        ...(canEdit ? [{ id: 'rename', label: t('project_chat.rename', 'Rename'), icon: PencilLine, onSelect: onRename }] : []),
        { id: 'bee', label: t('project_work.chats.bee_answers_menu', 'Bee answers…'), icon: Sparkles, onSelect: () => props.onBeeAnswers(true) },
        ...forEditors,
        ...(canDelete ? [{ id: 'delete', label: t('project_chat.delete_chat', 'Delete chat'), icon: Trash2, danger: true, onSelect: () => void actions.onDelete() }] : []),
    ];
}

export default function TeamChatHeader(props: TeamChatHeaderProps) {
    const { t } = useTranslation();
    const { chat, role, project } = props;
    const slot = useContext(FrameItemHeaderSlot);
    const canEdit = role === 'owner' || role === 'editor';
    const [renaming, setRenaming] = useState(false);
    const actions = useHeaderActions(props);
    const { patch, confirmDialog } = actions;
    const items = useChatMenu(props, canEdit, () => setRenaming(true), actions);
    const title = chat.title || t('project_chat.untitled_team_chat', 'Team chat');
    const header = (
        <div data-testid="team-chat-header">
            <PageHeader
                title={chat.archived ? t('project_work.chats.title_archived', '{title} (archived)', { title }) : title}
                crumbs={[
                    { label: t('project_home.list.title', 'Projects'), onClick: props.onOpenProjects },
                    ...(project ? [{ label: project.name, onClick: props.onOpenProject }] : []),
                    { label: t('project_home.tab.chats', 'Chats'), onClick: props.onBack },
                ]}
                // Alone in the project there is no team to name: the chip would only say "Team chat" over a chat of one.
                home={props.peopleCount > 1 ? <HomeChip home={{ kind: 'project', projectName: project?.name || '' }} label={teamChatChip(t, props.peopleCount)} /> : undefined}
                secondary={(
                    <>
                        <ItemViewers type="chat" id={chat.id} />
                        {props.onToggleSearch && (
                            <IconButton icon={Search} label={t('project_chat.search_in_chat', 'Search in this chat')} pressed={!!props.searchOpen}
                                onClick={props.onToggleSearch} data-testid="team-chat-search-toggle" />
                        )}
                    </>
                )}
                more={<Menu items={items} label={t('project_chat.chat_actions', 'Chat actions')} />}
            />
        </div>
    );
    return (
        <>
            {/* In the frame the header sits in the frame's slot (once it is there); on its own it is drawn here. */}
            {slot === undefined ? header : slot && createPortal(header, slot)}
            {renaming && <RenameDialog title={chat.title || ''} onSave={next => patch({ title: next })} onClose={() => setRenaming(false)} />}
            {props.beeAnswersOpen && (
                <BeeAnswersDialog projectId={props.projectId} chat={chat} agents={props.agents} canEdit={canEdit}
                    onChange={patch} onClose={() => props.onBeeAnswers(false)} />
            )}
            {confirmDialog}
        </>
    );
}
