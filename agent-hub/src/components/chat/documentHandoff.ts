// A Bee Flow document handed to a new regular chat from another page ("Edit" in Documents): the chat opens and the
// document stands beside it, where the person says what should change and Bee makes it. Kept here until the chat's
// side panel takes it (on mount, or at once when it is already on screen). A document of a project starts its chat
// in that project: the hub takes the project as the new chat's context (onDocumentHandoffProject).
// Edit again on the same document opens the chat Edit opened for it before while that chat is still in use (used in
// the last eight hours, editChatReuse.ts), as Edit does for an Office file. A new chat gets its id only with its first
// message, so the document is tied to its chat then (noteDocumentChat), not when Edit opens it.
import { HUB_HOME_PATH, openNewDirectChat } from '@/AgentHub/hubUrl';
import { apiRequest } from '@/api/typedRequest';
import { navigate } from '@/router/history';
import scopedStorage from '@/utils/scopedStorage';
import { rememberDocumentsReturn } from './documentsReturn';
import { usedRecently } from './editChatReuse';

let pending: string | null = null;
let pendingProject: string | null = null;
const HANDOFF_EVENT = 'beeflow:document-handoff';

/** The chat Edit opened for each Bee Flow document, per person: { [documentId]: conversationId }. */
const DOCUMENT_CHATS = 'documents.documentChats';
/** Documents remembered at most; the oldest go first. */
const MAX_DOCUMENT_CHATS = 50;
/** The document Edit handed to a new chat that has no id yet. */
let awaitingChat: string | null = null;
/** A document to show beside an existing chat once that chat is on screen. */
let parkedForChat: { conversationId: string; documentId: string } | null = null;
const PARKED_FOR_CHAT_EVENT = 'beeflow:document-for-chat';

const keptChats = (): Record<string, string> => scopedStorage.getJSON<Record<string, string>>(DOCUMENT_CHATS, {}) ?? {};

function rememberDocumentChat(documentId: string, conversationId: string): void {
    const kept = { ...keptChats() };
    delete kept[documentId];
    kept[documentId] = conversationId;
    const ids = Object.keys(kept);
    for (const id of ids.slice(0, Math.max(0, ids.length - MAX_DOCUMENT_CHATS))) delete kept[id];
    scopedStorage.setJSON(DOCUMENT_CHATS, kept);
}

/** Whether the chat still exists and was used within the reuse window. */
async function stillInUse(conversationId: string): Promise<boolean> {
    try {
        const res = await apiRequest('GET /ai/direct/conversations/{id}', { params: { id: conversationId } });
        const messages = ((await res.json()) as { messages?: unknown }).messages;
        return usedRecently(Array.isArray(messages) ? messages : [], Date.now());
    } catch {
        return false;
    }
}

/**
 * Open a chat with this document beside it: the chat Edit opened for it before while that one is still in use,
 * otherwise a new regular chat, in the document's project when it is filed in one.
 */
export async function editDocumentInChat(documentId: string, projectId: string | null = null): Promise<void> {
    const before = keptChats()[documentId];
    if (before && await stillInUse(before)) {
        const path = `/app/d/${encodeURIComponent(before)}`;
        parkedForChat = { conversationId: before, documentId };
        rememberDocumentChat(documentId, before);
        rememberDocumentsReturn(path);
        navigate(path, { state: { page: 'agents' } });
        window.dispatchEvent(new Event(PARKED_FOR_CHAT_EVENT));
        return;
    }
    pending = documentId;
    pendingProject = projectId;
    awaitingChat = documentId;
    rememberDocumentsReturn(HUB_HOME_PATH);
    openNewDirectChat();
    window.dispatchEvent(new Event(HANDOFF_EVENT));
}

/**
 * The chat on screen and the document beside it: a new chat Edit opened for this document that now has its id is
 * remembered as that document's chat.
 */
export function noteDocumentChat(chatId: string | null, documentId: string | null): void {
    if (!chatId || !documentId || documentId !== awaitingChat) return;
    awaitingChat = null;
    rememberDocumentChat(documentId, chatId);
}

/** The document waiting to be shown beside this existing chat, left parked; null when there is none for it. */
export function documentParkedForChat(chatId: string | null): string | null {
    return parkedForChat && chatId && parkedForChat.conversationId === chatId ? parkedForChat.documentId : null;
}

/** The document to show beside this existing chat, taken once. */
export function takeDocumentForChat(chatId: string | null): string | null {
    const id = documentParkedForChat(chatId);
    if (id) parkedForChat = null;
    return id;
}

/** Call `parked` whenever a document is parked for an existing chat, until the returned stop is called. */
export function onDocumentParkedForChat(parked: () => void): () => void {
    window.addEventListener(PARKED_FOR_CHAT_EVENT, parked);
    return () => window.removeEventListener(PARKED_FOR_CHAT_EVENT, parked);
}

/** The document waiting for the chat's side panel, taken once. */
export function takeDocumentHandoff(): string | null {
    const taken = pending;
    pending = null;
    return taken;
}

/** The chat's side panel takes a handed document now and whenever one arrives, until the returned stop is called. */
export function onDocumentHandoff(open: (documentId: string) => void): () => void {
    const claim = () => {
        const id = takeDocumentHandoff();
        if (id) open(id);
    };
    claim();
    window.addEventListener(HANDOFF_EVENT, claim);
    return () => window.removeEventListener(HANDOFF_EVENT, claim);
}

/** The hub takes the project of a handed document as the new chat's context, now and whenever one arrives. */
export function onDocumentHandoffProject(adopt: (projectId: string) => void): () => void {
    const claim = () => {
        const id = pendingProject;
        pendingProject = null;
        if (id) adopt(id);
    };
    claim();
    window.addEventListener(HANDOFF_EVENT, claim);
    return () => window.removeEventListener(HANDOFF_EVENT, claim);
}
