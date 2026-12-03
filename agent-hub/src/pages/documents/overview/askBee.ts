// "Ask Bee" about a file: always the regular chat, with the file open on the right. A file that belongs to a chat
// opens that chat, at the version that was on screen; a file without one starts a new chat with the file attached
// (its own bytes, so it stays the file it is).
import { apiRequest } from '@/api/typedRequest';
import { parkComposerFiles, parkFileOpen } from '@/components/chat/composerHandoff';
import { navigate } from '@/router/history';

export interface AskBeeTarget {
    name: string;
    /** The version on screen; null: the newest. */
    version: number | null;
    /** The chat the file belongs to, when it has one. */
    conversation?: { id: string; kind: 'direct' | 'agent'; agentId?: string } | null;
    /** Where its bytes are (the person's own storage key), for a file without a chat. */
    storageKey?: string | null;
}

/** The address of a conversation: an agent's chat, or a direct one. */
export const conversationPath = (c: NonNullable<AskBeeTarget['conversation']>): string => (
    c.kind === 'agent' && c.agentId ? `/app/a/${encodeURIComponent(c.agentId)}/${encodeURIComponent(c.id)}` : `/app/d/${encodeURIComponent(c.id)}`
);

export async function askBee(target: AskBeeTarget): Promise<void> {
    if (target.conversation) {
        parkFileOpen({ conversationId: target.conversation.id, name: target.name, version: target.version });
        navigate(conversationPath(target.conversation), { state: { page: 'agents' } });
        return;
    }
    if (!target.storageKey) return;
    const res = await apiRequest('GET /api/storage/file/{fileKey}', { params: { fileKey: target.storageKey } });
    const blob = await res.blob();
    parkComposerFiles([new File([await blob.arrayBuffer()], target.name, { type: blob.type })]);
    navigate('/app', { state: { page: 'agents' } });
}
