// "Ask Bee" beside a page: the chat about this page, in the panel every kind
// of document has. It stays beside the page, in the project the page is in.

import { useEffect } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { RetryModelTiers } from '@/components/chat/MessageItem/MessageActionsRow';
import useModelTiers from '../notebook/hooks/useModelTiers';
import NotebookChat from '../notebook/NotebookChat';
import useDocumentChat, { type DocumentChatOptions } from './useDocumentChat';
import { BEE_PANEL } from './BeePanel';

export interface DocumentBeePanelProps extends Omit<DocumentChatOptions, 'selectedTier'> {
    readOnly: boolean;
    onClose: () => void;
}

/**
 * A document named in an answer: this page is open already, another one opens in its place. Without this the chat
 * shell would take it for the panel beside the main chat, which is not on screen here (so: before its listener).
 */
function useOpenHere(documentId: string) {
    useEffect(() => {
        const onOpen = (e: Event) => {
            const { id, href } = (e as CustomEvent<{ id?: string; href?: string } | null>).detail || {};
            if (!id) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (id === documentId) return;
            window.history.pushState({}, '', href || `/app/documents/${id}`);
            window.dispatchEvent(new PopStateEvent('popstate'));
        };
        window.addEventListener('beeflow:open-document-side', onOpen, { capture: true });
        return () => window.removeEventListener('beeflow:open-document-side', onOpen, { capture: true });
    }, [documentId]);
}

export default function DocumentBeePanel({ readOnly, onClose, ...chatOptions }: DocumentBeePanelProps) {
    const { t } = useTranslation();
    useOpenHere(chatOptions.documentId);
    const { modelTiers, selectedTier, setSelectedTier } = useModelTiers();
    const chat = useDocumentChat({ ...chatOptions, selectedTier });
    const prompts = [
        t('doc_library.ask.summarise', 'Summarise this document'),
        ...(readOnly ? [t('documents_editor.bee.page_questions', 'Which questions does this leave open?')] : [
            t('doc_library.ask.shorten', 'Make it shorter'),
            t('doc_library.ask.formal', 'Make the tone more formal'),
        ]),
    ];
    return (
        <aside className={BEE_PANEL} aria-label={t('documents_editor.bee.title', 'Ask Bee')} data-testid="document-bee">
            <NotebookChat
                messages={chat.messages} isLoading={chat.isLoading} locked={false}
                onSend={chat.send} onStop={chat.stop} onRetry={chat.retry} onEdit={chat.edit}
                modelTiers={modelTiers as RetryModelTiers} selectedTier={selectedTier} onTierChange={setSelectedTier}
                onNewChat={chat.newChat} clearingChat={chat.loading} onClose={onClose}
                unsent={chat.unsent} onUnsentShown={chat.onUnsentShown}
                chatSource="direct" conversationId={chat.conversationId}
                start={{
                    intro: readOnly
                        ? t('documents_editor.bee.page_intro_reader', 'Bee reads this page and answers your questions. Ask anything, or start with:')
                        : t('documents_editor.bee.page_intro', 'Bee reads this page and proposes changes that you accept or reject. Ask anything, or start with:'),
                    prompts,
                }}
                placeholder={t('documents_editor.bee.page_placeholder', 'Ask about this page')}
            />
        </aside>
    );
}
