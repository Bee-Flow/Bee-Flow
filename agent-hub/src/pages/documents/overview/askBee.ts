// "Ask Bee" about a file: always the regular chat, with the file open on the right. A file from a regular chat opens
// that chat at the version that was on screen; a file in the library, a picture too, is put in a chat by the server
// (a new regular chat, in its project when it is filed in one) and that chat opens with the file beside it. An agent's chat has no
// file panel (its turns carry no selection in a file: only the regular chat's route reads one), so a file from an
// agent's chat goes into a new regular chat as an attachment instead.
import { askBeeAboutFile, chatFileBytes, putLibraryFileInChat } from '@/api/libraryFilesApi';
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

/** How long a chat Edit opened stays the one Edit opens again for its file, counted from its newest message. */
export const EDIT_CHAT_REUSE_MS = 8 * 60 * 60 * 1000;

interface ChatRow { role?: unknown; timestamp?: unknown; files?: unknown; fileOpen?: { documentId?: unknown; version?: unknown } | null }
interface CardRow { name?: unknown; officeOf?: { name?: unknown; line?: unknown; version?: unknown; library?: { documentId?: unknown } | null } | null }

const lower = (v: unknown): string => (typeof v === 'string' ? v.toLowerCase() : '');
const rowsOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Whether a row brought a file into the chat, and whether that file is this one (by its Documents file, or its name). */
function fileOfRow(row: ChatRow, documentId: string, name: string): 'this' | 'other' | null {
    if (row.fileOpen) return row.fileOpen.documentId === documentId ? 'this' : 'other';
    const cards = rowsOf(row.files).map((c) => (c as CardRow | null)?.officeOf).filter(Boolean);
    if (!cards.length) return null;
    const wanted = lower(name);
    return cards.some((of) => of?.library?.documentId === documentId || (wanted && (lower(of?.name) === wanted || lower(of?.line) === wanted))) ? 'this' : 'other';
}

/** The newest version of the Documents file this chat holds (what Edit put in, or a change written to the file). */
function libraryVersionIn(rows: readonly ChatRow[], documentId: string): number {
    let newest = 0;
    for (const row of rows) {
        if (row.fileOpen?.documentId === documentId && typeof row.fileOpen.version === 'number') newest = Math.max(newest, row.fileOpen.version);
        for (const card of rowsOf(row.files)) {
            const of = (card as CardRow | null)?.officeOf;
            if (of?.library?.documentId === documentId && typeof of.version === 'number') newest = Math.max(newest, of.version);
        }
    }
    return newest;
}

/**
 * Whether the chat is still at work on this file: used within EDIT_CHAT_REUSE_MS, and the newest file brought into it
 * is still this one (the person did not move on to another file there).
 */
function stillOnThisFile(rows: readonly ChatRow[], documentId: string, name: string, now: number): boolean {
    const newestAt = Math.max(0, ...rows.map((r) => (typeof r.timestamp === 'string' ? Date.parse(r.timestamp) : 0)).filter(Number.isFinite));
    if (!newestAt || now - newestAt > EDIT_CHAT_REUSE_MS) return false;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
        const file = fileOfRow(rows[i] as ChatRow, documentId, name);
        if (file) return file === 'this';
    }
    return false;
}

/**
 * The chat Edit opened for this file before, when Edit should open it again instead of another chat:
 *   - the person has said nothing in it yet and the file is still at the version it was put in at, or
 *   - the person is still at work on this file there: the chat was used in the last eight hours and the newest file
 *     brought into it is still this one. A newer version of the file is then put into it first (`behind`).
 * Null otherwise: a new chat.
 */
async function reusableEditChat(documentId: string, version: number | null): Promise<(EditChat & { behind: boolean; spoke: boolean }) | null> {
    const kept = scopedStorage.getJSON<Record<string, EditChat>>(EDIT_CHATS, {}) ?? {};
    const chat = kept[documentId];
    if (!chat?.conversationId) return null;
    try {
        const res = await apiRequest('GET /ai/direct/conversations/{id}', { params: { id: chat.conversationId } });
        const rows = rowsOf(((await res.json()) as { messages?: unknown }).messages) as ChatRow[];
        const spoke = rows.some((m) => m?.role === 'user');
        if (!spoke) return version !== null && chat.version === version ? { ...chat, behind: false, spoke } : null;
        if (!stillOnThisFile(rows, documentId, chat.name, Date.now())) return null;
        return { ...chat, behind: version !== null && libraryVersionIn(rows, documentId) < version, spoke };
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
 * file's current version, when known. The chat Edit opened for it before is opened again while nothing was said there,
 * or while the person is still at work on this file there (reusableEditChat); otherwise Edit makes a new chat. A chat
 * nothing was said in goes when it is left without a word (AgentHub/untouchedFileChats).
 */
export async function askBeeAboutLibraryFile(documentId: string, fallbackName: string, version: number | null = null): Promise<void> {
    const again = await reusableEditChat(documentId, version);
    if (again) {
        if (again.behind) await putLibraryFileInChat(documentId, again.conversationId);
        rememberEditChat(documentId, { conversationId: again.conversationId, version, name: again.name });
        // Still nobody said anything in it: left again without a word, it goes. A chat with words in it always stays.
        if (!again.spoke) markMadeForFile(again.conversationId);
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
