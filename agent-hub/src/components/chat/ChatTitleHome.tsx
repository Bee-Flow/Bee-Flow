// The title of an open chat with its home chip (redesign 5.2): private, or the
// project a chat is shared into, whose members read along. The chip opens the
// one Share dialog (components/projects/frame/ItemHomeControl). A chat that is
// only filed under a project stays private: filing is the owner's bookkeeping,
// sharing is what lets members in.

import { useProjectQuery } from '@/api/queries/projects';
import ItemHomeControl from '@/components/projects/frame/ItemHomeControl';
import useTranslation from '@/hooks/useTranslation';
import { displayChatTitle } from '@/utils/chatTitle';

/** What the hub knows about the open chat: the conversation as loaded, or its row in the chat list. */
export interface ChatHomeSource {
    id?: string | null;
    title?: unknown;
    project_id?: unknown;
    shared_scope?: unknown;
    user_id?: unknown;
}

/** The project a chat is shared into, or null for a private chat (also one that is only filed under a project). */
export function sharedProjectOf(chat: ChatHomeSource): string | null {
    return chat.shared_scope === 'project' && typeof chat.project_id === 'string' && chat.project_id ? chat.project_id : null;
}

export default function ChatTitleHome({ chat, me }: { chat: ChatHomeSource & { id: string }; me: { id?: string; name?: string } | null }) {
    const { t } = useTranslation();
    const projectId = sharedProjectOf(chat);
    const project = useProjectQuery(projectId);
    const title = displayChatTitle(chat.title, t);
    const isOwner = typeof chat.user_id !== 'string' || chat.user_id === me?.id;
    return (
        <div className="flex min-w-0 items-center gap-2" data-testid="chat-title-home">
            <h1 className="m-0 min-w-0 truncate text-[length:var(--ui-text-md)] font-semibold text-[var(--ui-text)]" title={title}>{title}</h1>
            <ItemHomeControl
                kind="chat" id={chat.id} name={title}
                project={projectId ? { id: projectId, name: project.data?.name || t('shell.chats.in_project', 'In a project') } : null}
                isOwner={isOwner} me={me?.id} meName={me?.name}
            />
        </div>
    );
}
