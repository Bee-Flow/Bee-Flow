// A file picked in the chat's "From Documents": a picture goes with the message being written (it is material for
// the answer, as an upload would be); any other file is put into this chat as "Edit" in Documents puts it (a card,
// its changes the file's next versions in Documents) and shown beside the chat. A chat that is not saved yet gets
// the file the way "Edit" does: a new chat with the file in it.
import { libraryFileBytes, putLibraryFileInChat } from '@/api/libraryFilesApi';
import { handFilesToComposer } from '@/components/chat/composerHandoff';
import { focusChatBox, openFileBeside } from '@/components/chat/sideFile/sideFileEvents';
import { askBeeAboutLibraryFile } from '@/pages/documents/overview/askBee';
import type { PickerDocument } from './DocumentPickerPopover';

interface Ports {
    /** The saved chat on screen, or null. */
    conversationId: string | null;
    /** The row the server put in the chat, shown in it. */
    addMessage: (message: Record<string, unknown>) => void;
    /** Something went wrong: say so with the file's name. */
    failed: (name: string) => void;
}

/** The name the chat's card gives the file, else the row's. */
function cardName(message: Record<string, unknown>, fallback: string): string {
    const files = Array.isArray(message.files) ? message.files as Array<{ officeOf?: { name?: unknown }; name?: unknown }> : [];
    const named = files.map((f) => f?.officeOf?.name ?? f?.name).find((n): n is string => typeof n === 'string' && !!n);
    return named ?? fallback;
}

export async function pickLibraryFile(row: PickerDocument, ports: Ports): Promise<void> {
    const name = row.name || '';
    try {
        if (row.file?.family === 'picture') {
            handFilesToComposer([await libraryFileBytes(row.id, name)]);
            // The person says what to do with it next.
            focusChatBox();
            return;
        }
        if (!ports.conversationId) {
            await askBeeAboutLibraryFile(row.id, name, row.file?.version ?? null);
            return;
        }
        const message = await putLibraryFileInChat(row.id, ports.conversationId);
        ports.addMessage(message);
        openFileBeside({ name: cardName(message, name) });
    } catch {
        ports.failed(name);
    }
}
