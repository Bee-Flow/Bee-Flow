// The chat on screen, when it is shared into a project, for the stored files its messages show (./storedFileScope.ts).
import { useMemo, type ReactNode } from 'react';
import { StoredFileScopeContext, type SharedThreadType } from './storedFileScope';

interface OpenChat {
    id?: unknown;
    shared_scope?: unknown;
}

export default function StoredFileScopeProvider({ conversation, type, children }: { conversation: OpenChat | null | undefined; type: SharedThreadType; children: ReactNode }) {
    const id = typeof conversation?.id === 'string' && conversation.id ? conversation.id : null;
    const shared = conversation?.shared_scope === 'project';
    const scope = useMemo(() => (shared && id ? { conversationId: id, type } : null), [shared, id, type]);
    return <StoredFileScopeContext.Provider value={scope}>{children}</StoredFileScopeContext.Provider>;
}
