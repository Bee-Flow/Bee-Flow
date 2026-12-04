// The files of the person's chats as overview items: one per file row the chat itself lists (an upload with every
// version made of it, or a file the chat made), and one per picture. A file of none of the families (a text file,
// a zip) is left out, and so is a library file the chat works on ("Ask Bee" on a file in Documents): its newest
// version is the library file's own, which the overview lists as that file, and an upload (a picture too) with the bytes
// of one of the person's library files (the server names it). A row knows its conversation, so "Ask Bee" can go back to it.
import { chatFileList, type ChatFileRow, type ChatImageItem } from '@/components/chat/sources/chatFileList';
import { storageKeyOfUrl } from '@/components/chat/sideFile/fileVersions';
import { familyOfFileName, type Family } from './families';
import type { ChatFilesConversation } from './useChatFiles';

interface ItemBase { id: string; name: string; family: Family; updatedAt?: string | null }

export interface ChatItem extends ItemBase { source: 'chat'; file: ChatFileRow; conversation: ChatFilesConversation }
export interface PictureItem extends ItemBase { source: 'picture'; picture: ChatImageItem; conversation: ChatFilesConversation }

const isoOf = (at: string | number | undefined, fallback: string): string => {
    if (at === undefined || at === '') return fallback;
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
};

/** A stored version of a library file (`users/<owner>/library/<document>/<version file>`). */
const isLibraryKey = (storageKey: string | undefined): boolean => {
    const parts = (storageKey ?? '').split('/');
    return parts.length === 5 && parts[0] === 'users' && parts[2] === 'library';
};

function fileItems(conversation: ChatFilesConversation, rows: ChatFileRow[]): ChatItem[] {
    return rows.flatMap((file): ChatItem[] => {
        const family = familyOfFileName(file.name);
        if (!family || file.library || isLibraryKey(file.versions[0]?.key)) return [];
        return [{ source: 'chat', id: `chat:${conversation.id}:${file.id}`, name: file.name, family, updatedAt: isoOf(file.versions[0]?.at, conversation.updatedAt), file, conversation }];
    });
}

function pictureItems(conversation: ChatFilesConversation, images: ChatImageItem[]): PictureItem[] {
    return images.filter((picture) => !picture.library).map((picture) => ({
        source: 'picture', id: `picture:${conversation.id}:${picture.id}`, name: picture.name || picture.img.filename || '', family: 'image',
        updatedAt: isoOf(conversation.messages[picture.last]?.timestamp as string | number | undefined, conversation.updatedAt), picture, conversation,
    }));
}

/** Every file row and picture of these conversations. */
export function chatItemsOf(conversations: readonly ChatFilesConversation[]): Array<ChatItem | PictureItem> {
    return conversations.flatMap((conversation) => {
        const files = chatFileList(conversation.messages);
        return [...fileItems(conversation, files.rows), ...pictureItems(conversation, files.images)];
    });
}

/** Where a version (null: the newest) of a chat file or picture is stored; null when it is not a stored file. */
export function storedKeyOf(item: ChatItem | PictureItem, version: number | null): string | null {
    if (item.source === 'picture') return storageKeyOfUrl(item.picture.img.url) || null;
    const asked = version === null ? item.file.versions[0] : item.file.versions.find((v) => v.version === version);
    return asked ? asked.key : null;
}
