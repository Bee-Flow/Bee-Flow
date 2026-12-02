// The three-dot menu of one row of the Chats tab. A team chat: rename, archive (or restore), pin, delete, each for
// who may. A chat of mine with Bee: make it a team chat or private again, rename, and while it is private move it out
// of the project or delete it (a chat the members can read is made private first).

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, FolderOutput, Lock, PencilLine, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { directConversationsOptions } from '@/api/queries/hubData';
import { useDeleteProjectChat, useUpdateProjectChat, type TeamChat } from '@/api/queries/projectChats';
import { projectKeys } from '@/api/queries/projects';
import { apiRequest } from '@/api/typedRequest';
import { toast } from '@/components/shared/Toast';
import useConfirm from '@/components/shared/useConfirm';
import { useTranslation } from '@/hooks/useTranslation';
import { Menu, type MenuItem } from '@/ui/Menu';
import { isPlaceholderChatTitle } from '@/utils/chatTitle';
import { projectErrorText } from '../projectErrorText';
import { isTeamItem, type ChatRowContext } from './chatRowModel';
import { RenameDialog } from './TeamChatHeader';
import type { ChatListItem } from './useChatList';

type AiItem = Extract<ChatListItem, { kind: 'ai' }>;
type AiChange = { do: 'rename'; title: string } | { do: 'moveOut' } | { do: 'delete' };

/** What can be done to a chat of mine with Bee, on the route of its own kind. */
async function changeAiChat(projectId: string, item: AiItem, change: AiChange): Promise<void> {
    if (change.do === 'moveOut') {
        await apiRequest('PUT /api/projects/{id}/conversations', { params: { id: projectId }, body: { unassign: [{ id: item.id, type: item.type }] } });
    } else if (item.type === 'agent') {
        const params = { id: String(item.agentId), convId: item.id };
        if (change.do === 'rename') await apiRequest('PATCH /agents/{id}/conversations/{convId}', { params, body: { title: change.title } });
        else await apiRequest('DELETE /agents/{id}/conversations/{convId}', { params });
    } else if (change.do === 'rename') {
        await apiRequest('PATCH /ai/direct/conversations/{id}', { params: { id: item.id }, body: { title: change.title } });
    } else {
        await apiRequest('DELETE /ai/direct/conversations/{id}', { params: { id: item.id } });
    }
}

/** Rename, move out and delete of a chat with Bee; every list that shows it follows. */
function useAiChatChange(projectId: string, item: AiItem) {
    const { t } = useTranslation();
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (next: AiChange) => changeAiChat(projectId, item, next),
        onError: (failure) => toast.error(projectErrorText(t, failure)),
        onSuccess: (_done, next) => {
            void qc.invalidateQueries({ queryKey: projectKeys.myChats(projectId) });
            void qc.invalidateQueries({ queryKey: projectKeys.threads(projectId) });
            void qc.invalidateQueries({ queryKey: directConversationsOptions().queryKey });
            if (next.do === 'moveOut') toast.success(t('project_flow.chats.moved_out', 'The chat is out of the project. You find it with your other chats.'));
        },
    });
}

function AiRowMenu({ item, ctx }: { item: AiItem; ctx: ChatRowContext }) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const [renaming, setRenaming] = useState(false);
    const change = useAiChatChange(ctx.projectId, item);
    const remove = async () => {
        const ok = await confirm({
            title: t('project_flow.chats.delete_title', 'Delete this chat?'),
            description: t('project_flow.chats.delete_body', 'All its messages are deleted. This cannot be undone.'),
            confirmLabel: t('project_chat.delete', 'Delete'), cancelLabel: t('project_chat.cancel', 'Cancel'), destructive: true,
        });
        if (ok) change.mutate({ do: 'delete' });
    };
    const { key: rowKey } = item;
    const disabled = ctx.busyKey === rowKey || change.isPending;
    const items: MenuItem[] = [];
    if (item.mine) items.push({ id: 'rename', label: t('project_chat.rename', 'Rename'), icon: PencilLine, disabled, onSelect: () => setRenaming(true) });
    if (item.mine && item.shared) items.push({ id: 'private', label: t('project_work.chats.make_private', 'Make private'), icon: Lock, disabled, onSelect: () => ctx.onShare(item, false) });
    else if (item.mine && ctx.canShare) items.push({ id: 'team', label: t('project_work.chats.make_team', 'Make team chat'), icon: Users, disabled, onSelect: () => ctx.onShare(item, true) });
    // A private chat is nobody else's to see, so only a chat the members can read is pinned for everyone.
    if (isTeamItem(item) && ctx.pin) items.push(...ctx.pin.menuItems('chat', item.id, item.title));
    if (item.mine && !item.shared) {
        items.push({ id: 'move-out', label: t('project_flow.chats.move_out', 'Move out of the project'), icon: FolderOutput, disabled, onSelect: () => change.mutate({ do: 'moveOut' }) });
        items.push({ id: 'delete', label: t('project_chat.delete_chat', 'Delete chat'), icon: Trash2, danger: true, disabled, onSelect: () => void remove() });
    }
    if (!items.length) return null;
    return (
        <>
            <Menu items={items} />
            {renaming && <RenameDialog title={isPlaceholderChatTitle(item.title) ? '' : item.title} onSave={(title) => change.mutate({ do: 'rename', title })} onClose={() => setRenaming(false)} />}
            {confirmDialog}
        </>
    );
}

function TeamRowMenu({ item, chat, ctx }: { item: ChatListItem; chat: TeamChat; ctx: ChatRowContext }) {
    const { t } = useTranslation();
    const { confirm, confirmDialog } = useConfirm();
    const [renaming, setRenaming] = useState(false);
    const onError = (failure: Error) => toast.error(projectErrorText(t, failure));
    const update = useUpdateProjectChat(ctx.projectId, chat.id);
    const remove = useDeleteProjectChat(ctx.projectId);
    const onDelete = async () => {
        const ok = await confirm({
            title: t('project_chat.delete_chat_title', 'Delete this team chat?'),
            description: t('project_chat.delete_chat_body', 'All its messages are deleted for everyone in the project. This cannot be undone.'),
            confirmLabel: t('project_chat.delete', 'Delete'), cancelLabel: t('project_chat.cancel', 'Cancel'), destructive: true,
        });
        if (ok) remove.mutate(chat.id, { onError });
    };
    const archive: MenuItem = chat.archived
        ? { id: 'archive', label: t('project_chat.unarchive', 'Restore from archive'), icon: ArchiveRestore, onSelect: () => update.mutate({ archived: false }, { onError }) }
        : { id: 'archive', label: t('project_chat.archive', 'Archive'), icon: Archive, onSelect: () => update.mutate({ archived: true }, { onError }) };
    // The server's rule: the person who started it, and the project's owner always.
    const mayDelete = ctx.canShare && (ctx.isOwner || (!!ctx.me && chat.createdBy === ctx.me));
    const items: MenuItem[] = [
        ...(ctx.canShare ? [{ id: 'rename', label: t('project_chat.rename', 'Rename'), icon: PencilLine, onSelect: () => setRenaming(true) }] : []),
        ...(ctx.pin && !chat.archived ? ctx.pin.menuItems('chat', chat.id, item.title) : []),
        ...(ctx.canShare ? [archive] : []),
        ...(mayDelete ? [{ id: 'delete', label: t('project_chat.delete_chat', 'Delete chat'), icon: Trash2, danger: true, onSelect: () => void onDelete() }] : []),
    ];
    if (!items.length) return null;
    return (
        <>
            <Menu items={items} />
            {renaming && <RenameDialog title={chat.title || ''} onSave={(title) => update.mutate({ title }, { onError })} onClose={() => setRenaming(false)} />}
            {confirmDialog}
        </>
    );
}

export default function ChatRowMenu({ item, ctx }: { item: ChatListItem; ctx: ChatRowContext }) {
    return item.kind === 'team' ? <TeamRowMenu item={item} chat={item.chat} ctx={ctx} /> : <AiRowMenu item={item} ctx={ctx} />;
}
