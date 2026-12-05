/** Meetings — the meeting notes filed into a team project (features/projectLibrary), from the project's own listing. */

import React from 'react';

import { MeetingsTab as Meetings } from '@/features/projectLibrary';

import type { SolutionState } from '../hooks/useSolution';

export function MeetingsTab({ sol }: { sol: SolutionState }) {
    const data = sol.resources.data;
    return <Meetings meetings={data ? data.meetings : null} loading={sol.resources.isLoading} error={sol.resources.error} refetch={() => sol.resources.refetch()} />;
}
