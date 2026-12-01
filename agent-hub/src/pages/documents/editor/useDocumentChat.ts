// The chat about an open document, in the panel beside it: an ordinary chat
// turn that names the document (as a chat with the document in its side panel
// does), in the document's project when it is in one. The conversation is the
// reader's own and stays in their chat list; reopening the document continues
// it, and "New chat" starts the next one.

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefusedError } from '@/api/mutate';
import { apiRequest } from '@/api/typedRequest';
import useChatEngine from '@/hooks/useChatEngine';
import type { ChatMessage } from '@/hooks/useChatEngine/types';
import { logger } from '@/utils/logger';
import { hasRenderableContent, normalizeLoadedMessages, type ShapedMessage } from '@/utils/messageShape';
import scopedStorage from '@/utils/scopedStorage';
import useUnsentQuestion from '../notebook/hooks/useUnsentQuestion';

const storageId = (documentId: string) => `documentChat:${documentId}`;

/** The saved conversation as the panel shows it; null when it is gone or no longer the reader's. */
async function loadConversation(id: string): Promise<ChatMessage[] | null> {
    let res: Response;
    try {
        res = await apiRequest('GET /ai/direct/conversations/{id}', { params: { id } });
    } catch (err) {
        if (err instanceof RefusedError) return null;
        throw err;
    }
    const data = await res.json() as { messages?: unknown };
    const raw = typeof data.messages === 'string' ? JSON.parse(data.messages) : data.messages;
    return normalizeLoadedMessages<ChatMessage & ShapedMessage>(Array.isArray(raw) ? raw : [])
        .filter((m) => m.role !== 'tool' && m.role !== 'system' && hasRenderableContent(m));
}

export interface DocumentChatOptions {
    documentId: string;
    projectId?: string | null;
    selectedTier: string;
    /** Saves what was typed, so Bee reads the document as it is on screen. */
    flush: () => Promise<unknown>;
}

export default function useDocumentChat({ documentId, projectId, selectedTier, flush }: DocumentChatOptions) {
    const [conversationId, setConversationId] = useState<string | null>(() => scopedStorage.getItem(storageId(documentId)));
    const [restoreId] = useState(conversationId);
    // Read once per open: from then on the panel's own messages are the newest.
    const restore = useQuery({
        queryKey: ['document-chat', restoreId], enabled: !!restoreId, queryFn: () => loadConversation(restoreId || ''),
        staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false,
    });
    const loading = !!restoreId && restore.isPending;

    const keep = useCallback((id: string | null) => {
        setConversationId(id);
        if (id) scopedStorage.setItem(storageId(documentId), id);
        else scopedStorage.removeItem(storageId(documentId));
    }, [documentId]);

    const directMode = useMemo(() => ({ enabled: true, modelTier: selectedTier }), [selectedTier]);
    const { keeper, unsent, onUnsentShown } = useUnsentQuestion(`document:${documentId}`);
    const engine = useChatEngine({
        questionKeeper: keeper,
        selectedAgent: null,
        currentConversation: useMemo(() => (conversationId ? { id: conversationId } : null), [conversationId]),
        activeProject: useMemo(() => (projectId ? { id: projectId } : null), [projectId]),
        directMode,
        getNotebookPayload: useCallback(() => ({ sidePanelDocument: { id: documentId } }), [documentId]),
        onConversationCreated: keep,
        onDirectConversationCreated: useCallback((info: unknown) => {
            const id = (info as { conversationId?: unknown } | null)?.conversationId;
            if (typeof id === 'string' && id) keep(id);
        }, [keep]),
        reloadConversation: useCallback(() => (conversationId ? loadConversation(conversationId) : Promise.resolve(null)), [conversationId]),
    });
    const { messages, setMessages, sendMessage, stopGenerating } = engine;

    // The conversation this document was last asked about, once per open.
    const restored = restore.data;
    const [shown, setShown] = useState(false);
    if (restored !== undefined && !shown) {
        setShown(true);
        if (restored) setMessages(restored); else setConversationId(null);
    }
    useEffect(() => { if (restored === null) scopedStorage.removeItem(storageId(documentId)); }, [restored, documentId]);

    const send = useCallback((text: string, attachments: unknown[] = []) => {
        if (!text.trim() && !attachments.length) return;
        flush().catch((err) => logger.debug('the save path reports', err)).finally(() => { void sendMessage(text, attachments as never); });
    }, [flush, sendMessage]);

    const newChat = useCallback(() => {
        stopGenerating();
        setMessages([]);
        keep(null);
    }, [stopGenerating, setMessages, keep]);

    return { messages, conversationId, loading, isLoading: engine.isLoading, send, stop: stopGenerating, retry: engine.retryMessage, edit: engine.editAndRegenerate, newChat, unsent, onUnsentShown };
}
