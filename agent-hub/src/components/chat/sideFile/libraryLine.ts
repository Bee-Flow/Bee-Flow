// A file of the chat that is a file in Documents (put into the chat with Edit or "Ask Bee", changed there): its
// versions are the library's, all of them, so the panel beside the chat, its version menu and the card's version list
// say the same as Documents. The chat's own cards of the line still win for the versions they hold (their changed
// parts are outlined); a version the chat has not seen yet is read from the library, which is asked again as soon as
// the chat holds a newer version than it said. Only for somebody who may change the file: a reader's changes are
// copies in the chat, numbered there.
import { createContext, useEffect, useMemo } from 'react';
import { libraryMessages, useLibraryFile } from '@/components/files/libraryVersions';
import { fileVersionsOf } from './fileVersions';

interface CardLike { officeOf?: { name?: unknown; line?: unknown; library?: { documentId?: unknown } | null } | null }

const lower = (v: unknown): string => (typeof v === 'string' ? v.toLowerCase() : '');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The Documents file `name`'s line in this chat is a version of, or null. */
export function libraryDocumentOf(messages: readonly unknown[], name: string): string | null {
    const wanted = lower(name);
    if (!wanted) return null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const cards = list((messages[i] as { files?: unknown } | null)?.files) as CardLike[];
        for (let j = cards.length - 1; j >= 0; j -= 1) {
            const of = cards[j]?.officeOf;
            const id = of?.library?.documentId;
            if (typeof id === 'string' && id && (lower(of?.name) === wanted || lower(of?.line) === wanted)) return id;
        }
    }
    return null;
}

/** The library file of the panel's file, for the panel's version menu (null: a file of the chat only). */
export const LibraryLineContext = createContext<string | null>(null);

/** The messages the panel reads `name`'s versions from, and the library file they come from (null: none). */
export function useLibraryLine(messages: readonly unknown[], name: string): { documentId: string | null; messages: readonly unknown[] } {
    const documentId = useMemo(() => libraryDocumentOf(messages, name), [messages, name]);
    const query = useLibraryFile(documentId);
    const view = query.data;
    const editable = !!view?.canEdit;
    const chatNewest = useMemo(() => Math.max(0, ...fileVersionsOf(messages, name).map((v) => v.version)), [messages, name]);
    const libraryNewest = view ? Math.max(0, ...view.versions.map((v) => v.version)) : 0;
    const { refetch } = query;
    useEffect(() => {
        if (editable && chatNewest > libraryNewest) void refetch();
    }, [editable, chatNewest, libraryNewest, refetch]);
    const merged = useMemo(() => (view && editable ? [...libraryMessages(view, name), ...messages] : messages), [view, editable, name, messages]);
    return { documentId: editable ? documentId : null, messages: merged };
}
