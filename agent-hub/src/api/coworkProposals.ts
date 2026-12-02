// What Cowork proposes to change in a cowork's plan (server/usecases/coworkProposals.mts): a repair after the plan
// kept failing, or an offer to make a steady AI step fixed. Nothing is applied until the owner approves it here; an
// approved fixed step can be undone (POST /api/cowork/:id/plan/restore).

import { useRef, useState, useEffect } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { PlanJob, PlanParameter, PlanState } from './coworkPlan.types';
import { readCoworkReply } from './readCoworkReply';
import { apiJson, apiRequest } from './typedRequest';
import { getCoworkPlan } from './coworkPlanApi';
import { isMaking } from './coworkState';
import { coworkPlanKey, QUIET_PLAN_POLL_MS } from './queries/coworkPlan';

type ProposalKind = 'repair' | 'fixed_step';
type ProposalStatus = 'open' | 'approved' | 'dismissed' | 'stale';
type StepKind = 'fixed' | 'ai' | 'ask' | 'deliver';

/** A changed step's own text (its instruction, a message), before and after. */
export interface ProposalText { before: string; after: string }
export interface ProposalChange { id: string; title: string; kind: StepKind; change: 'added' | 'changed' | 'removed'; text?: ProposalText[] }

export interface ProposalReplay { done: boolean; total: number; same: number; differs: number; partial: number; notReplayable: number }

export interface CoworkProposal {
    id: string;
    kind: ProposalKind;
    reasonCode: string;
    stepId: string | null;
    stepTitle: string | null;
    status: ProposalStatus;
    fingerprint: string;
    createdAt: string | null;
    decidedAt: string | null;
    changes: ProposalChange[];
    widens: string[];
    replay: ProposalReplay | null;
    undoVersion: number | null;
    /** An automatic fix of the wiring that is still the plan: who waits for whom, who reads from whom now (step titles). */
    recipients?: string[];
    parameterChanges?: Array<PlanParameter & { before: string }>;
    wiring?: Array<{ kind: 'waits' | 'reads'; step: string; other: string }>;
    /** A change its owner asked for, while open: every step as it will be once approved, in the order they run. */
    steps?: Array<{ id: string; title: string }>;
}

interface ProposalList { proposals: CoworkProposal[] }

const listOf = (answer: unknown): CoworkProposal[] => {
    const list = answer && typeof answer === 'object' ? (answer as { proposals?: unknown }).proposals : null;
    return Array.isArray(list) ? list as CoworkProposal[] : [];
};

const interactionKey = (id: string) => ['cowork', 'task-interaction', id] as const;

const coworkProposalsKey = (coworkId: string) => ['cowork', 'proposals', coworkId] as const;

const readProposals = (coworkId: string) => apiJson<'GET /api/cowork/{id}/proposals', ProposalList>('GET /api/cowork/{id}/proposals', { params: { id: coworkId } });

/** Why a change is not offered, as the server says it: a sentence, and a code to act on. */
export class CoworkChangeError extends Error {
    constructor(message: string, public readonly code: string | null) {
        super(message);
        this.name = 'CoworkChangeError';
    }
}

/** How often the state of a change that is being worked out is read. */
const CHANGE_POLL_MS = 1500;

/**
 * A change is a job of the server: follow it until it is over, the plan on screen with it. It goes on without this page;
 * a page that comes back finds it on the plan (`PlanState.job`, kind 'change').
 */
async function changeDone(client: QueryClient, coworkId: string, started: PlanJob): Promise<void> {
    const key = coworkPlanKey(coworkId);
    client.setQueryData<PlanState>(key, (state) => (state ? { ...state, job: started } : state));
    for (let job: PlanJob | null | undefined = started; isMaking(job) && job?.id === started.id;) {
        await new Promise((resolve) => { setTimeout(resolve, CHANGE_POLL_MS); });
        const state = await getCoworkPlan(coworkId);
        client.setQueryData(key, state);
        job = state.job;
        if (job?.id === started.id && (job.status === 'failed' || job.status === 'stopped')) throw new CoworkChangeError(job.error ?? '', job.errorCode);
    }
}

/** The item's proposals, newest first. */
export function useCoworkProposals(coworkId: string) {
    return useQuery<CoworkProposal[], Error>({
        queryKey: coworkProposalsKey(coworkId),
        queryFn: async () => listOf(await readProposals(coworkId)),
        staleTime: 15_000,
        retry: false,
        // Decided, or worked out, in another tab: it shows here too.
        refetchInterval: QUIET_PLAN_POLL_MS,
        refetchOnWindowFocus: 'always',
    });
}

/** Approve, put aside, or undo. Each answer is read again where it shows: the plan, the list, Needs you. */
export function useCoworkProposalActions(coworkId: string) {
    const client = useQueryClient();
    const settle = (answer: unknown) => {
        if (answer && typeof answer === 'object' && 'proposals' in answer) client.setQueryData(coworkProposalsKey(coworkId), listOf(answer));
        else void client.invalidateQueries({ queryKey: coworkProposalsKey(coworkId) });
        void client.invalidateQueries({ queryKey: coworkPlanKey(coworkId) });
        void client.invalidateQueries({ queryKey: ['cowork', 'needs-you'] });
        // An approved change adds to the instructions, and a version brought back brings its own back.
        void client.invalidateQueries({ queryKey: ['cowork', 'item', coworkId] });
    };
    // Refused: it was decided elsewhere, or it is about steps that are gone. Nothing that is over is asked again.
    const refused = () => client.invalidateQueries({ queryKey: ['cowork'] });
    const approve = useMutation<ProposalList, Error, { proposalId: string; fingerprint: string }>({
        mutationKey: interactionKey(coworkId),
        mutationFn: ({ proposalId, fingerprint }) => apiJson<'POST /api/cowork/{id}/proposals/{proposalId}/approve', ProposalList>(
            'POST /api/cowork/{id}/proposals/{proposalId}/approve', { params: { id: coworkId, proposalId }, body: { fingerprint } }),
        onSuccess: settle,
        onError: refused,
    });
    const dismiss = useMutation<ProposalList, Error, string>({
        mutationKey: interactionKey(coworkId),
        mutationFn: (proposalId) => apiJson<'POST /api/cowork/{id}/proposals/{proposalId}/dismiss', ProposalList>(
            'POST /api/cowork/{id}/proposals/{proposalId}/dismiss', { params: { id: coworkId, proposalId }, body: {} }),
        onSuccess: settle,
        onError: refused,
    });
    /** Bring an earlier version back, with the instructions it went with (the answer says whether: `instructions`). */
    const restore = useMutation<PlanState, Error, number>({
        mutationFn: (version) => apiJson<'POST /api/cowork/{id}/plan/restore', PlanState>('POST /api/cowork/{id}/plan/restore', { params: { id: coworkId }, body: { version } }),
        onSuccess: settle,
    });
    const requestChange = useMutation<ProposalList, Error, { instruction: string; scope?: { fingerprint: string; stepIds: string[] } } | { remove: { fingerprint: string; stepIds: string[] } } | { parameter: PlanParameter & { before: string } }>({
        mutationKey: interactionKey(coworkId),
        mutationFn: async (body) => {
            const answer = await apiJson<'POST /api/cowork/{id}/proposals', ProposalList & { job?: PlanJob | null }>(
                'POST /api/cowork/{id}/proposals', { params: { id: coworkId }, body: { ...body, background: true } });
            if (!answer.job) return answer;
            await changeDone(client, coworkId, answer.job);
            return readProposals(coworkId);
        },
        onSuccess: settle,
    });
    return { approve, dismiss, restore, requestChange };
}

export type CoworkGlobalDestination = 'new_task' | 'attention' | 'shared_tasks' | 'teamwork' | 'preferences' | 'templates' | 'org';
export type CoworkPeopleDestination = 'give' | 'pass' | 'template' | 'share';
type CoworkReplyAction = CoworkGlobalDestination | CoworkPeopleDestination | 'goal' | 'memory' | 'budget' | 'changes' | 'proof' | 'test' | 'compare' | 'run' | 'pause' | 'resume' | 'delete' | 'answer' | 'change' | 'result' | 'history' | 'when' | 'what' | 'uses' | 'sends' | 'actions' | 'steps' | 'people' | 'share' | 'review' | 'overview';
export interface ClockProposal { repeatInterval: 'daily' | 'weekdays' | 'weekly'; daysOfWeek: string[] | null; timeOfDay: string; timezone: string; nextRunAt: string }
export type CoworkSettingChoice = 'what' | 'when' | 'uses' | 'sends';
export interface CoworkReply { section?: string; ownerOnly?: boolean; responses?: string[]; tasks?: {id: string; title: string; detail: string; shared?: boolean}[]; switchTo?: string; choices?: CoworkSettingChoice[]; remove?: {fingerprint: string; stepIds: string[]}; schedule?: ClockProposal; answer: string; action: CoworkReplyAction; instruction: string }
export interface CoworkMessage { role: 'user' | 'assistant'; text: string }

interface ConversationRequest {
    message: string; view: string; history: CoworkMessage[]; scope?: { stepIds: string[]; fingerprint: string };
}

export function useCoworkConversation(id: string) {
    const [partial, setPartial] = useState('');
    const controller = useRef<AbortController | null>(null);
    useEffect(() => () => controller.current?.abort(), [id]);
    const mutation = useMutation({
        mutationKey: interactionKey(id),
        onSettled: () => setPartial(''),
        mutationFn: async (body: ConversationRequest) => {
            controller.current = new AbortController();
            const {signal} = controller.current;
            const response = await apiRequest('POST /api/cowork/{id}/conversation', {
                params: { id }, body, init: { headers: { Accept: 'text/event-stream' }, signal },
            });
            return readCoworkReply<CoworkReply>(response, signal, setPartial);
        },
    });
    return { ...mutation, partial };
}
