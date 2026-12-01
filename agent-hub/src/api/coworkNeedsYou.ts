// "Needs you" over GET /api/cowork/needs-you (server/usecases/coworkNeedsYou.mts): everything in Cowork that waits for
// its owner, most urgent first. Titles, statuses and a review's own reason; never what a run read.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiJson } from './typedRequest';
import type { CoworkSetupCause } from './cowork.types';

type CoworkNeedKind = 'decision' | 'review' | 'sign_in' | 'repair' | 'incomplete' | 'ai_failed' | 'plan' | 'setup' | 'failed';

/** Why a last run failed, as a class (server usecases/coworkRunWords.mts). */
export type CoworkFailureCause = 'permission' | 'sign_in' | 'reads' | 'nothing_found' | 'ai_failed' | 'nothing_to_do' | 'timeout' | 'waits' | 'step' | 'other';
/** Why a run ended, where there is a code for it (server stores/coworkRunCodes.mts). */
export type CoworkRunCode = 'stopped' | 'rejected' | 'deadline' | 'budget' | 'policy' | 'plan_refused' | 'interrupted' | 'ai_unavailable' | 'privacy';
type CoworkPlanNeed = 'first' | 'changed' | 'blocked' | 'gone';

export interface CoworkNeed {
    connection?: {canResume: boolean; providers: string[]};
    kind: CoworkNeedKind;
    itemId: string;
    title: string;
    runId: string | null;
    since: string | null;
    reason: string | null;
    plan: CoworkPlanNeed | null;
    /** A plan: how the try-out of exactly this plan went (null: none), and whether Cowork can fix its wiring itself. */
    tried?: 'running' | 'passed' | 'failed' | 'untried' | null;
    fixable?: boolean;
    /** A repair Cowork worked out: why, and the step it is about. */
    repair?: { proposalId: string; reasonCode: string; stepTitle: string | null } | null;
    /** A set-up that ended without steps: why, as a class. */
    cause?: CoworkSetupCause;
    /** A failed last run in words: the class of the cause, the step and the step it reads by their titles, the app by its name. */
    failure?: { cause: CoworkFailureCause; step: string | null; source: string | null; app: string | null; code?: CoworkRunCode | null };
    /** A plan: its steps are older than the instructions: make them again, they cannot be approved. */
    stale?: boolean;
    /** A plan: approving it waits for a test that passes. */
    blocksApproval?: boolean;
    /** It can be started by hand: "Run it again" is a way out. Absent from an older server. */
    canRun?: boolean;
    /** A decision: the question to decide (usePendingApproval), and who decides it when that is someone else. */
    approvalId?: string | null;
    decidedBy?: string | null;
    /** A review: the agent can go on with an answer; when not, close it ("I did it myself", "Not needed"). */
    canContinue?: boolean;
    /** The task has fixed steps, so "let the AI work it out every run" is a way out. */
    hasSteps?: boolean;
}

async function getNeedsYou(): Promise<CoworkNeed[]> {
    const body = await apiJson<'GET /api/cowork/needs-you', { needs?: CoworkNeed[] }>('GET /api/cowork/needs-you');
    return Array.isArray(body.needs) ? body.needs : [];
}

/** The list, read again every minute while the page is open, and after any Cowork change (key under 'cowork'). */
export function useCoworkNeedsYou(reloadKey = 0) {
    return useQuery<CoworkNeed[], Error>({
        queryKey: ['cowork', 'needs-you', reloadKey],
        queryFn: getNeedsYou,
        staleTime: 15_000,
        refetchInterval: 60_000,
        retry: false,
    });
}

/** The daily e-mail of this list (GET/PUT /api/cowork/daily-mail): the caller's own setting. */
export interface CoworkDailyMail {
    enabled: boolean;
    timeZone: string;
    /** The instance can send mail at all (a service mailbox is set up). */
    available: boolean;
}

const dailyMailKey = ['cowork', 'daily-mail'] as const;

export function useCoworkDailyMail() {
    const client = useQueryClient();
    const query = useQuery<CoworkDailyMail, Error>({
        queryKey: dailyMailKey,
        queryFn: () => apiJson<'GET /api/cowork/daily-mail', CoworkDailyMail>('GET /api/cowork/daily-mail'),
        retry: false,
    });
    // The owner's morning is the browser's time zone at the moment they switch it on.
    const save = useMutation<CoworkDailyMail, Error, boolean>({
        mutationFn: (enabled) => apiJson<'PUT /api/cowork/daily-mail', CoworkDailyMail>('PUT /api/cowork/daily-mail', {
            body: { enabled, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' },
        }),
        onSuccess: (saved) => { client.setQueryData(dailyMailKey, saved); },
    });
    return { query, save };
}
