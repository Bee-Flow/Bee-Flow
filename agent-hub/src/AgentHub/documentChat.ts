// The Bee Flow document panel and the chat it belongs to ("Edit" in Documents, components/chat/documentHandoff.ts):
//   - a new chat Edit opened for a document is remembered as that document's chat once it has its id (its first
//     message), so Edit again opens it instead of another new chat;
//   - a document Edit parked for an existing chat opens beside it once that chat is on screen with its messages, or at
//     once when that chat is already on screen behind Documents.
import { useEffect, useEffectEvent } from 'react';
import { noteDocumentChat, onDocumentParkedForChat, takeDocumentForChat } from '@/components/chat/documentHandoff';

export function useDocumentChat(chatId: string | null, loaded: boolean, document: { id: string | null; open: (id: string) => void } | undefined): void {
    const documentId = document?.id ?? null;
    useEffect(() => { noteDocumentChat(chatId, documentId); }, [chatId, documentId]);
    const openParked = useEffectEvent(() => {
        if (!loaded || !document) return;
        const id = takeDocumentForChat(chatId);
        if (id) document.open(id);
    });
    useEffect(() => { openParked(); }, [chatId, loaded]);
    useEffect(() => onDocumentParkedForChat(() => openParked()), []);
}
