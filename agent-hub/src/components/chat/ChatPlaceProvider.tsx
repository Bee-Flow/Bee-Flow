// The chat on screen and the project it is in, for the file cards inside it (chatPlaceContext).
import { useMemo, type ReactNode } from 'react';
import { ChatPlaceContext } from './chatPlaceContext';

export default function ChatPlaceProvider({ conversationId, project, children }: { conversationId: string | null; project: unknown; children: ReactNode }) {
    const projectId = typeof project === 'string' && project ? project : null;
    const place = useMemo(() => (conversationId ? { conversationId, projectId } : null), [conversationId, projectId]);
    return <ChatPlaceContext.Provider value={place}>{children}</ChatPlaceContext.Provider>;
}
