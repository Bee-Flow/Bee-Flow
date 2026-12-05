/**
 * Library — a team project's documents and reference (features/projectLibrary),
 * fed from the project's own listing and named from its member list.
 */

import React from 'react';

import { useCurrentUser } from '@/core/auth/AuthProvider';
import { LibraryTab as Library } from '@/features/projectLibrary';

import { useProjectMembers } from '../hooks/queries';
import type { SolutionState } from '../hooks/useSolution';
import type { FiledItem } from '../model/types';

const asItem = (row: FiledItem) => ({ id: row.id, name: row.name ?? row.title ?? '', userId: row.userId ?? row.ownerId ?? null, description: row.description ?? null });

export function LibraryTab({ id, sol }: { id: string; sol: SolutionState }) {
    const me = useCurrentUser();
    const members = useProjectMembers(id);
    const data = sol.resources.data;
    const people = members.data?.people ?? {};
    return (
        <Library
            projectId={id}
            role={sol.role}
            meId={me?.id}
            documents={data ? data.documents : null}
            notebooks={data?.notebooks ? data.notebooks.map(asItem) : null}
            knowledgeBases={data?.knowledgeBases ? data.knowledgeBases.map(asItem) : null}
            nameOf={(userId) => (userId ? people[userId] ?? '' : '')}
            loading={sol.resources.isLoading}
            error={sol.resources.error}
            refetch={() => Promise.all([sol.resources.refetch(), members.refetch()])}
        />
    );
}
