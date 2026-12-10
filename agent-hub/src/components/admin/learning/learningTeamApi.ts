// Team learning for admins: the assignment list, assigning and removing, and the training record download.
// Server: routes/ai/learningTeam.mts (and GET /api/compliance/iso/training/record for the Compliance Center).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAdminOrgScope } from '@/api/adminOrgScope';
import { apiJson, apiRequest, type ApiBody } from '@/api/typedRequest';
import { saveBlob } from '@/components/forms/resultFile';

export type AssignmentStatus = 'not_started' | 'in_progress' | 'done' | 'overdue' | 'unavailable';
export const ASSIGNMENT_STATUSES: readonly AssignmentStatus[] = ['overdue', 'not_started', 'in_progress', 'done', 'unavailable'];

/** One assignment with how many people stand where (learning/assignments.mts AssignmentSummary). */
export interface AssignmentSummary {
    id: string;
    targetType: 'course' | 'path';
    targetId: string;
    targetTitle: string;
    audienceType: 'everyone' | 'group';
    groupId: string | null;
    groupName: string | null;
    dueDate: string | null;
    remind: boolean;
    createdAt: string;
    courseIds: string[];
    assignees: number;
    counts: Record<AssignmentStatus, number>;
}

/** One assigned course of one person (org-overview `members[].assigned`). */
export interface AssignedCourse {
    assignmentId: string;
    courseId: string;
    status: AssignmentStatus;
    completedAt: string | null;
    score: number | null;
    lessonsDone: number;
    lessonsTotal: number;
    dueDate: string | null;
}

export interface AssignableCourse { id: string; title: string; own: boolean }
export interface AssignablePath { id: string; title: string; titleKey: string; courseIds: string[] }
export interface OrgGroup { id: string; name: string }

export interface AssignmentsRead {
    assignments: AssignmentSummary[];
    courses: AssignableCourse[];
    paths: AssignablePath[];
    groups: OrgGroup[];
}

export type NewAssignment = ApiBody<'POST /ai/learning/assignments'>;

export const learningAssignmentsKey = (orgId: string | null) => ['learning', 'assignments', orgId] as const;
/** The admin overview's cache (api/queries/orgReports useOrgAcademyOverviewQuery), refreshed after a change. */
const ACADEMY_OVERVIEW_PREFIX = ['org-reports', 'academy'] as const;

const orgQuery = (orgId: string | null) => (orgId ? { orgId } : undefined);

/** GET /ai/learning/assignments for the organisation the dashboard names (null: the caller's own). */
export function useLearningAssignmentsQuery() {
    const orgId = useAdminOrgScope();
    return useQuery<AssignmentsRead, Error>({
        queryKey: learningAssignmentsKey(orgId),
        queryFn: ({ signal }) => apiJson<'GET /ai/learning/assignments', AssignmentsRead>('GET /ai/learning/assignments', { query: orgQuery(orgId), init: { signal } }),
        staleTime: 0,
    });
}

/** Assign and remove; both refresh the list and the overview. */
export function useAssignmentMutations() {
    const orgId = useAdminOrgScope();
    const queryClient = useQueryClient();
    const refresh = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: learningAssignmentsKey(orgId) }),
            queryClient.invalidateQueries({ queryKey: ACADEMY_OVERVIEW_PREFIX }),
        ]);
    };
    const assign = useMutation({
        mutationFn: (body: NewAssignment) => apiRequest('POST /ai/learning/assignments', { query: orgQuery(orgId), body }),
        onSuccess: refresh,
    });
    const remove = useMutation({
        mutationFn: (id: string) => apiRequest('POST /ai/learning/assignments/remove', { query: orgQuery(orgId), body: { id } }),
        onSuccess: refresh,
    });
    return { assign, remove };
}

export interface RecordDownload {
    /** Which screen asks: the Learning Center admin view, or the Compliance Center. */
    source: 'learning' | 'compliance';
    orgId: string | null;
    format: 'csv' | 'pdf';
    from: string;
    to: string;
    locale: string;
}

function fileNameOf(res: Response, fallback: string): string {
    const header = res.headers.get('content-disposition') || '';
    const marker = 'filename="';
    const start = header.indexOf(marker);
    if (start < 0) return fallback;
    const end = header.indexOf('"', start + marker.length);
    return end > start ? header.slice(start + marker.length, end) : fallback;
}

/** Fetch the training record and hand it to the browser as a file. A refusal throws (RefusedError). */
export async function downloadTrainingRecord({ source, orgId, format, from, to, locale }: RecordDownload): Promise<void> {
    const range = { format, from: from || undefined, to: to || undefined, locale };
    const res = source === 'compliance'
        ? await apiRequest('GET /api/compliance/iso/training/record', { query: range })
        : await apiRequest('GET /ai/learning/training-record', { query: { ...range, ...orgQuery(orgId) } });
    saveBlob(await res.blob(), fileNameOf(res, `training-record.${format}`));
}
