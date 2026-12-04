// "Ask Bee" about a file: always the regular chat, with the file open on the right. A file from a regular chat opens
// that chat at the version that was on screen; a file in the library, a picture too, is put in a chat by the server
// (a new regular chat, in its project when it is filed in one) and that chat opens with the file beside it. An agent's chat has no
// file panel (its turns carry no selection in a file: only the regular chat's route reads one), so a file from an
// agent's chat goes into a new regular chat as an attachment instead.
import { askBeeAboutFile, chatFileBytes } from '@/api/libraryFilesApi';
import { askBeeWithFiles } from '@/components/chat/composerHandoff';
import { markMadeForFile, parkFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { rememberDocumentsReturn } from '@/components/chat/documentsReturn';
import { navigate } from '@/router/history';
import { apiRequest } from '@/api/typedRequest';
import scopedStorage from '@/utils/scopedStorage';

export interface ChatRef { id: string; kind: 'direct' | 'agent'; agentId?: string }

/** The address of a conversation: an agent's chat, or a direct one. */
export const conversationPath = (c: ChatRef): string => (
    c.kind === 'agent' && c.agentId ? `/app/a/${encodeURIComponent(c.agentId)}/${encodeURIComponent(c.id)}` : `/app/d/${encodeURIComponent(c.id)}`
);

/**
 * Open the regular chat a file belongs to, with this version (null: the newest) on the right; a file of an agent's
 * chat (stored under `key`) is attached to a new regular chat.
 */
export async function askBeeInChat(conversation: ChatRef, name: string, version: number | null, key: string | null = null): Promise<void> {
    if (conversation.kind === 'agent') {
        if (key) askBeeWithFiles([await chatFileBytes(key, name)]);
        return;
    }
    parkFileOpen({ conversationId: conversation.id, name, version });
    navigate(conversationPath(conversation), { state: { page: 'agents' } });
}

/** The chat Edit last opened for each library file, per person: { [documentId]: { conversationId, version, name } }. */
const EDIT_CHATS = 'documents.editChats';
/** Files remembered at most; the oldest go first. */
const MAX_EDIT_CHATS = 50;

interface EditChat { conversationId: string; version: number | null; name: string }

/**
 * The chat Edit opened for this file before, when the person has said nothing in it yet and the file is still at the
 * version it was put in at: opening it again is the same chat, not another "Untitled chat". Null otherwise.
 */
async function untouchedEditChat(documentId: string, version: number | null): Promise<EditChat | null> {
    const kept = scopedStorage.getJSON<Record<string, EditChat>>(EDIT_CHATS, {}) ?? {};
    const chat = kept[documentId];
    if (!chat?.conversationId || version === null || chat.version !== version) return null;
    try {
        const res = await apiRequest('GET /ai/direct/conversations/{id}', { params: { id: chat.conversationId } });
        const messages = ((await res.json()) as { messages?: unknown }).messages;
        return Array.isArray(messages) && !messages.some((m) => (m as { role?: unknown })?.role === 'user') ? chat : null;
    } catch {
        return null;
    }
}

function rememberEditChat(documentId: string, chat: EditChat): void {
    const kept = { ...(scopedStorage.getJSON<Record<string, EditChat>>(EDIT_CHATS, {}) ?? {}) };
    delete kept[documentId];
    kept[documentId] = chat;
    const ids = Object.keys(kept);
    for (const id of ids.slice(0, Math.max(0, ids.length - MAX_EDIT_CHATS))) delete kept[id];
    scopedStorage.setJSON(EDIT_CHATS, kept);
}

/**
 * A library file: the server puts it in a regular chat, which then opens with the file on the right. `version`: the
 * file's current version, when known; the chat Edit opened for it before is opened again while nothing was said there.
 * Left without a word, that chat goes (AgentHub/untouchedFileChats).
 */
export async function askBeeAboutLibraryFile(documentId: string, fallbackName: string, version: number | null = null): Promise<void> {
    const again = await untouchedEditChat(documentId, version);
    if (again) {
        // Still nobody said anything in it: left again without a word, it goes.
        markMadeForFile(again.conversationId);
        rememberDocumentsReturn(conversationPath({ id: again.conversationId, kind: 'direct' }));
        await askBeeInChat({ id: again.conversationId, kind: 'direct' }, again.name || fallbackName, null);
        return;
    }
    const { conversationId, name } = await askBeeAboutFile(documentId);
    rememberEditChat(documentId, { conversationId, version, name: name || fallbackName });
    markMadeForFile(conversationId);
    rememberDocumentsReturn(conversationPath({ id: conversationId, kind: 'direct' }));
    await askBeeInChat({ id: conversationId, kind: 'direct' }, name || fallbackName, null);
}

/**
 * A picture from a chat: attached to a new regular chat, like a file the person picked there, with Image on for that
 * chat (the stored switch is left alone), so an edit request is ready to send. Only a picture that is not a stored
 * file falls back to the chat it was made in.
 */
export async function askBeeAboutChatPicture(conversation: ChatRef, name: string, stored: string | null): Promise<void> {
    if (stored) {
        askBeeWithFiles([await chatFileBytes(stored, name)], '', { image: true });
        return;
    }
    if (conversation.kind === 'agent') return;
    navigate(conversationPath(conversation), { state: { page: 'agents' } });
}
