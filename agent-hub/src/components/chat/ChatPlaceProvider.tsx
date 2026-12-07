// The chat on screen and the project it is in, for the file cards inside it (chatPlaceContext), and, when the chat is
// shared into that project, for the stored files its messages show (storedFileScope).
import { useMemo, type ReactNode } from 'react';
import { ChatPlaceContext } from './chatPlaceContext';
import StoredFileScopeProvider from './StoredFileScopeProvider';
import type { SharedThreadType } from './storedFileScope';

export default function ChatPlaceProvider({ conversationId, project, sharedScope = null, kind = 'direct', children }: { conversationId: string | null; project: unknown; sharedScope?: unknown; kind?: SharedThreadType; children: ReactNode }) {
    const projectId = typeof project === 'string' && project ? project : null;
    const place = useMemo(() => (conversationId ? { conversationId, projectId } : null), [conversationId, projectId]);
    return (
        <ChatPlaceContext.Provider value={place}>
            <StoredFileScopeProvider conversation={{ id: conversationId, shared_scope: sharedScope }} type={kind}>{children}</StoredFileScopeProvider>
        </ChatPlaceContext.Provider>
    );
}
