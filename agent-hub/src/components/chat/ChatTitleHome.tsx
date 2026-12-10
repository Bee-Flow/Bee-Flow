// The title of an open chat with its home chip (redesign 5.2): private, or the
// project a chat is shared into, whose members read along. The chip opens the
// one Share dialog (components/projects/frame/ItemHomeControl). A chat that is
// only filed under a project stays private: filing is the owner's bookkeeping,
// sharing is what lets members in.
//
// The owner can also rename the chat and move it to (or out of) a project from
// here, with the dialogs in components/shell/sidebar/ChatDialogs.

import { useState } from 'react';
import { FolderInput, Pencil, Share2 } from 'lucide-react';
import { useProjectQuery, type Project } from '@/api/queries/projects';
import ItemHomeControl, { type HomeOverlay } from '@/components/projects/frame/ItemHomeControl';
import useTranslation from '@/hooks/useTranslation';
import { MoveDialog, RenameDialog } from '@/components/shell/sidebar/ChatDialogs';
import type { ChatRow } from '@/components/shell/sidebar/chatFilters';
import { Menu } from '@/ui/Menu';
import { useLearnHelp, withLearnItem } from '@/components/onboarding/learnHelp/useLearnHelp';
import { displayChatTitle } from '@/utils/chatTitle';

/** What the hub knows about the open chat: the conversation as loaded, or its row in the chat list. */
export interface ChatHomeSource {
    id?: string | null;
    title?: unknown;
    project_id?: unknown;
    shared_scope?: unknown;
    user_id?: unknown;
}

/** What the owner can do to the open chat from its title: the hub's own handlers (the sidebar row's) and the projects to move to. */
export interface ChatHomeActions {
    projects: readonly Project[];
    onRename?: (chat: ChatRow, title: string) => unknown;
    onMove?: (chat: ChatRow, project: Project | null) => unknown;
}

/** The project a chat is shared into, or null for a private chat (also one that is only filed under a project). */
function sharedProjectOf(chat: ChatHomeSource): string | null {
    return chat.shared_scope === 'project' && typeof chat.project_id === 'string' && chat.project_id ? chat.project_id : null;
}

/** The chat as the Chats page's dialogs read it. */
function rowOf(chat: ChatHomeSource & { id: string }, title: string): ChatRow {
    return {
        id: chat.id,
        title: typeof chat.title === 'string' ? chat.title : title,
        project_id: typeof chat.project_id === 'string' ? chat.project_id : null,
        shared_scope: typeof chat.shared_scope === 'string' ? chat.shared_scope : null,
    };
}

type Open = null | 'rename' | 'move';

/** Who owns the chat, the row the dialogs read, and the ⋯ menu: Share, Rename, Move to project. */
function useTitleMenu(chat: ChatHomeSource & { id: string }, title: string, { me, actions, setOpen, setShareOverlay }: {
    me: { id?: string } | null; actions: ChatHomeActions | undefined; setOpen: (o: Open) => void; setShareOverlay: (o: HomeOverlay) => void;
}) {
    const { t } = useTranslation();
    const isOwner = typeof chat.user_id !== 'string' || chat.user_id === me?.id;
    const row = rowOf(chat, title);
    const canMove = !!actions?.onMove && (actions.projects.length > 0 || !!row.project_id);
    const items = [
        // A private chat shows no chip (private is the default), so Share lives here.
        { id: 'share', label: t('shell.chats.share', 'Share…'), icon: Share2, onSelect: () => setShareOverlay('share') },
        ...(actions?.onRename ? [{ id: 'rename', label: t('shell.chats.rename', 'Rename'), icon: Pencil, onSelect: () => setOpen('rename') }] : []),
        ...(canMove ? [{ id: 'move', label: t('shell.chats.move', 'Move to project'), icon: FolderInput, onSelect: () => setOpen('move') }] : []),
    ];
    return { isOwner, row, canMove, items };
}

export default function ChatTitleHome({ chat, me, actions }: { chat: ChatHomeSource & { id: string }; me: { id?: string; name?: string } | null; actions?: ChatHomeActions }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState<Open>(null);
    const [shareOverlay, setShareOverlay] = useState<HomeOverlay>(null);
    const projectId = sharedProjectOf(chat);
    const project = useProjectQuery(projectId);
    const title = displayChatTitle(chat.title, t);
    const { isOwner, row, canMove, items } = useTitleMenu(chat, title, { me, actions, setOpen, setShareOverlay });
    // The chat's ⋯ menu also holds "Learn" (lessons and examples about chatting) where the plan has the Learning Center.
    const learn = useLearnHelp('chat');
    const menuItems = withLearnItem(isOwner ? items : [], learn.item);
    return (
        <div className="flex min-w-0 items-center gap-2" data-testid="chat-title-home">
            <h1 className="m-0 min-w-0 truncate text-[length:var(--ui-text-md)] font-semibold text-[var(--ui-text)]" title={title}>{title}</h1>
            <ItemHomeControl
                kind="chat" id={chat.id} name={title}
                project={projectId ? { id: projectId, name: project.data?.name || t('shell.chats.in_project', 'In a project') } : null}
                isOwner={isOwner} me={me?.id} meName={me?.name}
                onMove={canMove ? () => setOpen('move') : undefined}
                hideChipWhenPrivate overlay={shareOverlay} onOverlayChange={setShareOverlay}
            />
            {menuItems.length > 0 && <Menu label={t('shell.chats.more', 'More for {title}', { title })} items={menuItems} />}
            {learn.panel}
            {open === 'rename' && actions?.onRename && <RenameDialog chat={row} onClose={() => setOpen(null)} onRename={(next) => actions.onRename?.(row, next)} />}
            {open === 'move' && actions?.onMove && <MoveDialog chat={row} projects={actions.projects} onClose={() => setOpen(null)} onMove={(p) => actions.onMove?.(row, p)} />}
        </div>
    );
}
