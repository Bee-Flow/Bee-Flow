// "Ask Bee" about a file: always the regular chat, with the file open on the right. A file from a chat opens that
// chat at the version that was on screen; a file in the library is put in a chat by the server (a new regular chat,
// in its project when it is filed in one) and that chat opens with the file beside it.
import { askBeeAboutFile } from '@/api/libraryFilesApi';
import { parkFileOpen } from '@/components/chat/sideFile/fileOpenHandoff';
import { navigate } from '@/router/history';

export interface ChatRef { id: string; kind: 'direct' | 'agent'; agentId?: string }

/** The address of a conversation: an agent's chat, or a direct one. */
export const conversationPath = (c: ChatRef): string => (
    c.kind === 'agent' && c.agentId ? `/app/a/${encodeURIComponent(c.agentId)}/${encodeURIComponent(c.id)}` : `/app/d/${encodeURIComponent(c.id)}`
);

/** Open the chat a file belongs to, with this version (null: the newest) on the right. */
export function askBeeInChat(conversation: ChatRef, name: string, version: number | null): void {
    parkFileOpen({ conversationId: conversation.id, name, version });
    navigate(conversationPath(conversation), { state: { page: 'agents' } });
}

/** A library file: the server puts it in a regular chat, which then opens with the file on the right. */
export async function askBeeAboutLibraryFile(documentId: string, fallbackName: string): Promise<void> {
    const { conversationId, name } = await askBeeAboutFile(documentId);
    askBeeInChat({ id: conversationId, kind: 'direct' }, name || fallbackName, null);
}
