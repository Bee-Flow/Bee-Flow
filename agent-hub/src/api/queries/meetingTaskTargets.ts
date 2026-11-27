// Where the tasks from a meeting's action items go when the meeting is in no
// project yet: one of the member's projects, or their own "My tasks" project.
// Tasks live in a project, and a project's task dialog reads the meeting it
// is filed in, so choosing a place files the meeting there first.

import { useQuery } from '@tanstack/react-query';
import { apiJson, apiRequest } from '@/api/typedRequest';
import type { Project } from './projects';

/** The workspace projects the member may add tasks to (owner or editor), newest first as the server lists them. */
export function useTaskTargetProjects(enabled: boolean) {
    return useQuery<Project[], Error>({
        queryKey: ['meetingNotes', 'taskTargets'],
        enabled,
        staleTime: 30_000,
        queryFn: async () => {
            const rows = await apiJson<'GET /api/projects', Project[]>('GET /api/projects', { query: { kind: 'workspace' } });
            return (Array.isArray(rows) ? rows : []).filter((p) => !p.archivedAt && (p.permission ?? p.role) !== 'viewer');
        },
    });
}

/** File the meeting into the project (owner only; the server says why when it may not). */
export async function fileMeetingIntoProject(projectId: string, meetingId: string): Promise<void> {
    await apiRequest('PUT /api/projects/{id}/resources', { params: { id: projectId }, body: { kind: 'meeting', id: meetingId, attach: true } });
}

/** The member's own "My tasks" project: the one they own with that name, else a new one. */
export async function myTasksProject(projects: readonly Project[], userId: string, name: string): Promise<Project> {
    const own = projects.find((p) => p.ownerId === userId && p.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (own) return own;
    return apiJson<'POST /api/projects', Project>('POST /api/projects', { body: { name, kind: 'workspace' } });
}
