// The chat's files (chatFileList) for whatever inside the chat wants to know a file's versions: the version badge on
// a file card and on an attachment, and the file panel's version label. Without a provider (another kind of chat)
// nothing knows them, and no badge is drawn.
import { createContext, useContext } from 'react';
import { rowNamed, type ChatFileList, type ChatFileRow } from './chatFileList';

export const ChatFilesContext = createContext<ChatFileList | null>(null);

/** The file line a name belongs to in this chat, or null. */
export function useChatFileRow(name: string | null | undefined): ChatFileRow | null {
    const files = useContext(ChatFilesContext);
    return files && name ? rowNamed(files.rows, name) : null;
}
