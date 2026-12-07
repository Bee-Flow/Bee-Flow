/**
 * The files of the person's chats as library items, the phone's reading of
 * the web's overview/chatItems.ts over components/chat/sources/chatFileList:
 * one item per file line of a chat (an upload with the versions made of it,
 * or a file the chat made; a card continues the line its `officeOf.line`
 * names), and one per picture. A file of none of the families (a text file, a
 * zip) is left out, and so is a file that is a Documents file already (the
 * library lists it as that file).
 */

import { familyOfFileName, type Family } from './families';
import type { ChatFilesConversation, SkeletonMessage } from '../api/chatFiles';

export interface ChatFileItem {
    id: string;
    name: string;
    family: Family;
    /** How many versions the chat holds of it (1 for a picture). */
    versions: number;
    /** The newest version: its address, and where it is stored (for the PDF rendition). */
    url: string;
    storageKey: string;
    at: string | null;
    conversation: Pick<ChatFilesConversation, 'id' | 'kind' | 'agentId' | 'title' | 'projectId'>;
}

interface Line {
    name: string;
    versions: number;
    url: string;
    storageKey: string;
    at: string | null;
    library: boolean;
}

const STORAGE_FILE = '/api/storage/file/';

/** The storage key behind a stored-file address, or ''. */
export function keyOfStorageUrl(url: string): string {
    if (!url.startsWith(STORAGE_FILE)) return '';
    try {
        return url.slice(STORAGE_FILE.length).split('?')[0]!.split('/').map(decodeURIComponent).join('/');
    } catch {
        return '';
    }
}

interface Seen {
    url: string;
    storageKey: string;
    library: boolean;
}

function collectLines(messages: readonly SkeletonMessage[]): Line[] {
    const lines = new Map<string, Line>();
    const touch = (name: string, at: string | null, seen: Seen) => {
        const id = name.toLowerCase();
        const line = lines.get(id) ?? { name, versions: 0, url: '', storageKey: '', at: null, library: false };
        const storageKey = seen.storageKey || keyOfStorageUrl(seen.url) || line.storageKey;
        lines.set(id, { name: line.name, versions: line.versions + 1, url: seen.url || line.url, storageKey, at: at ?? line.at, library: seen.library || line.library });
    };
    for (const msg of messages) {
        if (msg.role === 'user') {
            for (const a of msg.attachments) if (a.name && !a.type.startsWith('image/')) touch(a.name, msg.timestamp, a);
            continue;
        }
        for (const card of msg.files) if (card.name) touch(card.line || card.name, msg.timestamp, card);
    }
    return [...lines.values()];
}

function pictureItems(c: ChatFilesConversation, conversation: ChatFileItem['conversation']): ChatFileItem[] {
    return c.messages.flatMap((msg, index) => {
        const made = msg.role === 'user' ? [] : msg.images.map((img) => ({ url: img.url, name: img.filename }));
        const sent = msg.role === 'user' ? msg.attachments.filter((a) => a.type.startsWith('image/') && !a.library).map((a) => ({ url: a.url, name: a.name })) : [];
        return [...sent, ...made]
            .filter((p) => p.url)
            .map((p, n) => ({
                id: `picture:${c.id}:${index}:${n}`,
                name: p.name || p.url.split('/').pop() || '',
                family: 'image' as const,
                versions: 1,
                url: p.url,
                storageKey: keyOfStorageUrl(p.url),
                at: msg.timestamp ?? c.updatedAt,
                conversation,
            }));
    });
}

export function chatFileItems(conversations: readonly ChatFilesConversation[]): ChatFileItem[] {
    return conversations.flatMap((c) => {
        const conversation = { id: c.id, kind: c.kind, agentId: c.agentId, title: c.title, projectId: c.projectId };
        const files = collectLines(c.messages).flatMap((line): ChatFileItem[] => {
            const family = familyOfFileName(line.name);
            if (!family || line.library) return [];
            return [{ id: `chat:${c.id}:${line.name.toLowerCase()}`, name: line.name, family, versions: line.versions, url: line.url, storageKey: line.storageKey, at: line.at ?? c.updatedAt, conversation }];
        });
        return [...files, ...pictureItems(c, conversation)];
    });
}

/**
 * Whether the server can keep this in Documents: a file line of a direct chat
 * (POST /files/from-chat reads direct chats and their Office files and PDFs
 * only). A picture is not kept, as on the web.
 */
export function canKeep(item: ChatFileItem): boolean {
    return item.id.startsWith('chat:') && item.conversation.kind === 'direct';
}

/** Where the chat a file came from opens: a direct chat, or the agent's chat. */
export function chatOf(conversation: ChatFileItem['conversation']): string {
    if (conversation.kind === 'agent' && conversation.agentId) return `/agents/${encodeURIComponent(conversation.agentId)}?c=${encodeURIComponent(conversation.id)}`;
    return `/chat/${encodeURIComponent(conversation.id)}`;
}
