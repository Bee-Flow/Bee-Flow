// An item open inside a project that does not live there (any more): its own address takes over, so neither the frame
// nor a reload shows it in a project it is not in.

import { useEffect } from 'react';
import { notebookRef } from '../notebookRef';
import { navigate } from '@/router/history';
import { projectRoutePath } from '@/utils/projectRoutes';

/**
 * `home` is the project the item lives in (null: none), as read since this pane opened; undefined while that is not known.
 * The address is replaced, not added: Back goes to where the item was opened from.
 */
export function useMovedAway(kind: 'document' | 'notebook', id: string, projectId: string, home: string | null | undefined): void {
    const away = home !== undefined && home !== projectId;
    useEffect(() => {
        if (!away) return;
        if (home) navigate(projectRoutePath(home, kind === 'document' ? 'documents' : 'notebooks', id), { replace: true, state: { page: 'projects', projectId: home } });
        else navigate(`/app/documents/${kind === 'document' ? id : notebookRef(id)}`, { replace: true, state: { page: 'documents' } });
    }, [away, home, kind, id, projectId]);
}
