/**
 * The files of the person's own chats (GET /api/me/files,
 * server/routes/meFiles.mts): per recent conversation the file fields of its
 * messages only (usecases/files/myFilesSkeleton.mts), a window at a time;
 * `before` asks for the next older window.
 */

import { api } from '@/core/api/client';
import { field, pick, shapeListOf } from '@/core/api/contract';

export interface SkeletonAttachment {
    name: string;
    type: string;
    url: string;
    storageKey: string;
    /** The person's own Documents file with these bytes: the library lists it as that file. */
    library: boolean;
}

export interface SkeletonCard {
    name: string;
    url: string;
    /** officeOf: the file line it continues, its version there, where it is stored. */
    line: string;
    version: number | null;
    storageKey: string;
    library: boolean;
}

export interface SkeletonImage {
    url: string;
    filename: string;
}

export interface SkeletonMessage {
    role: 'user' | 'assistant';
    timestamp: string | null;
    attachments: SkeletonAttachment[];
    files: SkeletonCard[];
    images: SkeletonImage[];
}

export interface ChatFilesConversation {
    id: string;
    kind: 'direct' | 'agent';
    agentId: string | null;
    title: string;
    updatedAt: string | null;
    projectId: string | null;
    messages: SkeletonMessage[];
}

export interface ChatFilesPage {
    conversations: ChatFilesConversation[];
    more: boolean;
    before: string | null;
}

type Loose = Record<string, unknown>;
const obj = (raw: unknown): Loose => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Loose) : {});
const hasLibrary = (raw: unknown) => typeof obj(raw).documentId === 'string';

function readCard(raw: unknown): SkeletonCard {
    const c = obj(raw);
    const of = obj(c.officeOf);
    return {
        name: field.str('')(of.name) || field.str('')(c.name),
        url: field.str('')(c.url),
        line: field.str('')(of.line),
        version: field.numOrNull(of.version),
        storageKey: field.str('')(of.storageKey),
        library: hasLibrary(of.library),
    };
}

function readAttachment(raw: unknown): SkeletonAttachment {
    const a = obj(raw);
    return { name: field.str('')(a.name), type: field.str('')(a.type), url: field.str('')(a.url), storageKey: field.str('')(a.storageKey), library: hasLibrary(a.library) };
}

function readMessage(raw: unknown): SkeletonMessage {
    const m = obj(raw);
    return {
        role: m.role === 'user' ? 'user' : 'assistant',
        timestamp: typeof m.timestamp === 'number' ? new Date(m.timestamp).toISOString() : field.strOrNull(m.timestamp),
        attachments: field.list(readAttachment)(m.attachments),
        files: field.list(readCard)(m.files),
        images: shapeListOf({ url: field.str(''), filename: field.str('') })(m.images),
    };
}

const readConversations = shapeListOf({
    id: field.str(''),
    kind: field.oneOf(['direct', 'agent'] as const, 'direct'),
    agentId: field.strOrNull,
    title: field.str(''),
    updatedAt: field.strOrNull,
    projectId: field.strOrNull,
    messages: field.list(readMessage),
});

export function readChatFilesPage(raw: unknown): ChatFilesPage {
    return { conversations: readConversations(pick(raw, 'conversations')), more: pick(raw, 'more') === true, before: field.strOrNull(pick(raw, 'before')) };
}

export async function fetchMyFiles(before: string | null, signal?: AbortSignal): Promise<ChatFilesPage> {
    return readChatFilesPage(await api.get<unknown>('/api/me/files', { query: before ? { before } : undefined, signal }));
}

/** A file of a conversation, kept in Documents with its versions (POST /files/from-chat); a project chat's in that project. */
export async function keepChatFile(conversationId: string, name: string, projectId?: string | null): Promise<{ id: string; already: boolean }> {
    const answer = await api.post<unknown>('/api/studio-documents/files/from-chat', { conversationId, name, ...(projectId ? { projectId } : {}) });
    return { id: field.str('')(pick(pick(answer, 'document'), 'id')), already: pick(answer, 'alreadyInDocuments') === true };
}
