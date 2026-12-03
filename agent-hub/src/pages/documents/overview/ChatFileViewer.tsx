// A file from one of the person's chats, open in the chat's own file panel (SideFilePanel) inside Documents:
// read-only (nothing is selected or restored here), with its version bar and Download, where it came from as plain
// text, and the one "Ask Bee" button, which opens that chat with this version on the right.
import { MessageCircle } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import SideFilePanel from '@/components/chat/sideFile/SideFilePanel';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import type { ChatItem } from './chatItems';

export interface ChatFileViewerProps {
    item: ChatItem;
    state: SideFileState;
    onAskBee: (item: ChatItem, version: number | null) => void;
    fullScreen: boolean;
}

export default function ChatFileViewer({ item, state, onAskBee, fullScreen }: ChatFileViewerProps) {
    const { t } = useTranslation();
    const title = item.conversation.title || t('documents_overview.origin.untitled_chat', 'Untitled chat');
    const where = item.conversation.projectId ? t('documents_overview.where.project', 'In a project') : t('documents_overview.where.private', 'Private');
    const toolbar = (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--ui-border)] px-4 py-2" data-testid="chat-file-toolbar">
            <span className={cx('min-w-0 flex-1 truncate text-[var(--ui-text-muted)]', TEXT_SM)} title={title}>
                {t('documents_overview.origin.from_chat', 'From chat ‘{title}’', { title })} · {where}
            </span>
            <Button size="sm" variant="secondary" icon={MessageCircle} onClick={() => onAskBee(item, state.file?.version ?? null)}
                title={t('documents_overview.ask_bee_open_chat', 'Opens the chat ‘{title}’', { title })} data-testid="ask-bee">
                {t('documents_overview.ask_bee', 'Ask Bee')}
            </Button>
        </div>
    );
    return <SideFilePanel state={state} messages={item.conversation.messages} conversationId={null} readOnly toolbar={toolbar} fullScreen={fullScreen} />;
}
