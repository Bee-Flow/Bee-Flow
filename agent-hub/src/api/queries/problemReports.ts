// "Report a problem": the member's report to their own administrators, and the administrators' triage of it
// (server: routes/feedback.js /report and /reports, core/feedback/problemReports.mts).

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson, apiRequest } from '../typedRequest';
import { recentFailedReferences } from '../recentFailures';

export type ReportStatus = 'new' | 'looking' | 'solved';

export interface ReportMessage {
    role: string;
    content: string;
    timestamp?: string | number | null;
}

/** What a report carries besides the description. All of it optional; ids and numbers only. */
export interface ReportPrefill {
    /** The reference of the failure the member reports (an error card's), put first. */
    correlationId?: string | null;
    conversationId?: string | null;
    agentId?: string | null;
    agentName?: string | null;
    model?: string | null;
    /** The step timings of the last answer (stage, milliseconds). */
    timings?: Array<{ stage: string; ms: number }>;
    /** The conversation, offered with "Add this conversation" (never in an incognito chat). */
    conversation?: () => ReportMessage[];
}

interface ReportContext {
    appVersion?: string;
    screen?: string | null;
    agentName?: string | null;
    model?: string | null;
    references?: string[];
    timings?: Array<{ stage: string; ms: number }>;
}

export interface ProblemReport {
    id: string;
    userId: string | null;
    userName: string | null;
    status: ReportStatus;
    comment: string;
    commentUnreadable?: boolean;
    conversationId: string | null;
    hasSnapshot: boolean;
    context: ReportContext;
    createdAt: string;
    updatedAt: string;
    solvedAt: string | null;
}

export interface TimingFigure {
    count: number;
    medianMs: number | null;
    p90Ms: number | null;
}

export interface TimingSummary {
    days: number;
    message: TimingFigure;
    toolResults: TimingFigure;
    answer: TimingFigure;
}

/** The references to send: the one reported first, then the tab's recent failures. */
function referencesFor(prefill: ReportPrefill | undefined): string[] {
    const own = prefill?.correlationId ? [prefill.correlationId] : [];
    return [...new Set([...own, ...recentFailedReferences()])].slice(0, 10);
}

/** The conversation to attach, when the member chose to and there is one. */
function attachedConversation(prefill: ReportPrefill, withConversation: boolean): ReportMessage[] | null {
    const messages = withConversation && prefill.conversation ? prefill.conversation() : [];
    return messages.length > 0 ? messages.slice(-200) : null;
}

export async function sendProblemReport(p: { comment: string; prefill?: ReportPrefill; withConversation: boolean; screen: string }): Promise<void> {
    const prefill = p.prefill ?? {};
    await apiRequest('POST /api/feedback/report', {
        body: {
            comment: p.comment,
            conversationId: prefill.conversationId ?? null,
            conversation: attachedConversation(prefill, p.withConversation),
            correlationIds: referencesFor(prefill),
            screen: p.screen.slice(0, 200),
            agentId: prefill.agentId ?? null,
            agentName: prefill.agentName ?? null,
            model: prefill.model ?? null,
            timings: prefill.timings?.slice(0, 20) ?? null,
        },
    });
}

function listProblemReports(orgId: string | null, status?: ReportStatus): Promise<{ reports: ProblemReport[]; timing: TimingSummary }> {
    return apiJson('GET /api/feedback/reports', { query: { ...(status ? { status } : {}), ...(orgId ? { orgId } : {}) } });
}

async function reportConversation(orgId: string | null, id: string): Promise<ReportMessage[]> {
    const res = await apiJson<'GET /api/feedback/reports/{id}/conversation', { messages: ReportMessage[] }>(
        'GET /api/feedback/reports/{id}/conversation', { params: { id }, query: orgId ? { orgId } : {} },
    );
    return res.messages;
}

async function setProblemReportStatus(orgId: string | null, id: string, status: ReportStatus): Promise<void> {
    await apiRequest('PATCH /api/feedback/reports/{id}', { params: { id }, query: orgId ? { orgId } : {}, body: { status } });
}

// ── The administrators' view (Organisation › Reports) ──────────────────────

const reportsKey = (orgId: string | null, status?: ReportStatus) => ['problem-reports', orgId, status ?? 'all'] as const;

export function useProblemReports(orgId: string | null, status?: ReportStatus) {
    return useQuery<{ reports: ProblemReport[]; timing: TimingSummary }, Error>({
        queryKey: reportsKey(orgId, status),
        queryFn: () => listProblemReports(orgId, status),
    });
}

export function useReportConversation(orgId: string | null, id: string | null) {
    return useQuery<ReportMessage[], Error>({
        queryKey: ['problem-report-conversation', orgId, id],
        queryFn: () => reportConversation(orgId, id as string),
        enabled: !!id,
        retry: false,
    });
}

export function useSetReportStatus(orgId: string | null) {
    const qc = useQueryClient();
    return useMutation<void, Error, { id: string; status: ReportStatus }>({
        mutationFn: ({ id, status }) => setProblemReportStatus(orgId, id, status),
        onSuccess: () => qc.invalidateQueries({ queryKey: ['problem-reports', orgId] }),
    });
}
