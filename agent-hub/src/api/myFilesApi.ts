// The files of the person's own chats (GET /api/me/files, server/usecases/files/listMyFiles.mts): per recent
// conversation the file fields of its messages, a window at a time. `before` asks for the next older window.
import type { ChatMessage } from '@/hooks/useChatEngine/types';
import { apiJson } from './typedRequest';

/** One of the person's conversations, with only the file fields of its messages. */
export interface ChatFilesConversation {
    id: string;
    kind: 'direct' | 'agent';
    agentId?: string;
    title: string;
    updatedAt: string;
    projectId?: string | null;
    messages: ChatMessage[];
}

export interface ChatFilesPage { conversations: ChatFilesConversation[]; window: number; more: boolean; before: string | null }

export async function fetchMyFiles(before: string | null): Promise<ChatFilesPage> {
    const page = await apiJson<'GET /api/me/files', Partial<ChatFilesPage>>('GET /api/me/files', before ? { query: { before } } : {});
    return {
        conversations: Array.isArray(page.conversations) ? page.conversations : [],
        window: Number(page.window) || 0, more: page.more === true, before: typeof page.before === 'string' ? page.before : null,
    };
}
