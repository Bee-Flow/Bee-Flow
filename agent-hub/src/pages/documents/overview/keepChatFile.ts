// A file from a chat becomes a file of Documents on the first thing a person does with it there: moving it to a
// folder, renaming it, sharing it, or "Edit". The save is quiet and idempotent (the server answers the same library
// file again, with the chat's newer versions added), so nobody is asked to "save to Documents" while already in
// Documents, and no second row appears. A file of a project chat is kept in that project.
import { saveChatFile } from '@/api/libraryFilesApi';
import type { LibraryRow } from '../documentQueries';
import type { ChatItem } from './chatItems';

/** The library file a chat file is (kept now, or kept before), as a row the library's own actions take. */
export async function keepChatFile(item: ChatItem): Promise<LibraryRow> {
    const projectId = item.conversation.projectId || undefined;
    const saved = await saveChatFile({ conversationId: item.conversation.id, name: item.name, ...(projectId ? { projectId } : {}) });
    const doc = saved.document;
    return {
        ...doc,
        id: doc.id,
        name: doc.name || item.name,
        docType: typeof doc.docType === 'string' ? doc.docType : 'file',
        userId: typeof doc.userId === 'string' ? doc.userId : '',
        projectId: projectId ?? (typeof doc.projectId === 'string' ? doc.projectId : null),
    };
}
