// "Ask Bee" about a file: always the regular chat, with the file open on the right. A file from a regular chat opens
// that chat at the version that was on screen; a file in the library is put in a chat by the server (a new regular
// chat, in its project when it is filed in one) and that chat opens with the file beside it. An agent's chat has no
// file panel (its turns carry no selection in a file: only the regular chat's route reads one), so a file from an
// agent's chat goes into a new regular chat as an attachment instead.
import { askBeeAboutFile, chatFileBytes, libraryFileBytes } from '@/api/libraryFilesApi';
import { askBeeWithFiles } from '@/components/chat/composerHandoff';
import { parkFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { navigate } from '@/router/history';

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

/** A library file: the server puts it in a regular chat, which then opens with the file on the right. */
export async function askBeeAboutLibraryFile(documentId: string, fallbackName: string): Promise<void> {
    const { conversationId, name } = await askBeeAboutFile(documentId);
    await askBeeInChat({ id: conversationId, kind: 'direct' }, name || fallbackName, null);
}

/**
 * A picture from a chat: its regular chat opens, where the picture already is (the chat's file panel shows files,
 * not pictures); a picture from an agent's chat is attached to a new regular chat.
 */
export async function askBeeAboutChatPicture(conversation: ChatRef, name: string, stored: string | null): Promise<void> {
    if (conversation.kind === 'agent') {
        if (stored) askBeeWithFiles([await chatFileBytes(stored, name)]);
        return;
    }
    navigate(conversationPath(conversation), { state: { page: 'agents' } });
}

/**
 * A picture in the library: attached to a new regular chat like any picture a person picks. The server does not put
 * a library picture in a chat itself (a protected picture is not handed to the model by reference).
 */
export async function askBeeAboutLibraryPicture(documentId: string, name: string, version: number | null): Promise<void> {
    askBeeWithFiles([await libraryFileBytes(documentId, name, version)]);
}
