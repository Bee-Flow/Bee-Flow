/**
 * The projects a person pinned to the sidebar (server/routes/projects/sidebarPins.mts):
 *
 *   GET /api/projects/sidebar-pins        { projectIds }   the caller's own pins, oldest first
 *   PUT /api/projects/:id/sidebar-pin     { pinned }       pin or unpin for the caller
 *
 * A person's own shortcut: the sidebar's Pinned section shows them above the
 * pinned chats. The toggle is optimistic and rolls back when the server
 * refuses (at most 20 pins).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiJson } from '../typedRequest';

export const projectSidebarPinsKey = ['projects', 'sidebar-pins'] as const;

const NO_PINS: readonly string[] = Object.freeze([]);

/** The answer read defensively: anything else than a list of ids is "nothing pinned". */
export function projectPinIdsOf(body: unknown): string[] {
    const ids = body && typeof body === 'object' ? (body as { projectIds?: unknown }).projectIds : null;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

/** The ids of the projects this person pinned, oldest pin first. */
export function useProjectSidebarPins(enabled = true): readonly string[] {
    const query = useQuery({
        queryKey: projectSidebarPinsKey,
        queryFn: async () => projectPinIdsOf(await apiJson('GET /api/projects/sidebar-pins')),
        enabled,
        staleTime: 60_000,
    });
    return query.data ?? NO_PINS;
}

/** Pin or unpin a project for this person. */
export function useSetProjectSidebarPin() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ projectId, pinned }: { projectId: string; pinned: boolean }) =>
            apiJson('PUT /api/projects/{id}/sidebar-pin', { params: { id: projectId }, body: { pinned } }),
        onMutate: async ({ projectId, pinned }) => {
            await qc.cancelQueries({ queryKey: projectSidebarPinsKey });
            const before = qc.getQueryData<string[]>(projectSidebarPinsKey);
            const rest = (before ?? []).filter(id => id !== projectId);
            qc.setQueryData<string[]>(projectSidebarPinsKey, pinned ? [...rest, projectId] : rest);
            return { before };
        },
        onError: (_err, _vars, ctx) => { qc.setQueryData(projectSidebarPinsKey, ctx?.before); },
        onSettled: () => qc.invalidateQueries({ queryKey: projectSidebarPinsKey }),
    });
}
