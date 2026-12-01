import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { startPlanMaking } from '../api/coworkPlanMake';
import { isMaking } from '../api/coworkState';
import { coworkPlanKey, useCoworkPlanActions, useCoworkPlanQuery } from '../api/queries/coworkPlan';
import type { PlanJob, PlanMakeProgress, PlanningTestStep, PlanState, PlanStep } from '../api/coworkPlan.types';

/**
 * "Make a plan": have Cowork make the steps of an item from its instructions and test them, and follow that.
 *
 *   const { making, start, stop } = useCoworkPlanMaker(coworkId);
 *
 * The making is a job of the server (server/usecases/coworkPlanJob.mts): it goes on when the page is left, and this hook
 * finds it again when the page comes back, whoever started it. `making` says where it stands: the phase, the steps of the
 * draft so far, and how it ended (the planner's words about the plan, or the sentence of a failure). How it ended is said
 * for a making this screen started or saw running; an older one is on the plan itself (`PlanState.job`).
 *
 * `start` resolves with the plan as it then is once the making is over; with undefined when it could not start, did not
 * end in a plan, or this screen is left before it did. `stop` stops it.
 */
export interface PlanMaking {
    running: boolean;
    phase: PlanMakeProgress['phase'] | null;
    testStep?: PlanningTestStep;
    /** The steps of the draft so far. */
    steps: Array<Pick<PlanStep, 'id' | 'title' | 'kind'> & { app?: string | null }>;
    /** What the planner said about the plan it made. */
    summary: string;
    /** The sentence of a failure; '' when it failed without one; null when it did not fail (a stop by its owner is none). */
    error: string | null;
}

const IDLE: PlanMaking = { running: false, phase: null, steps: [], summary: '', error: null };

const phaseOf = (job: PlanJob): PlanMakeProgress['phase'] => (job.phase && job.phase !== 'replaying' ? job.phase : 'thinking');

/** Where a job of the item's steps stands, as the page shows it. */
function makingOf(job: PlanJob): PlanMaking {
    const steps = job.steps ?? [];
    if (isMaking(job)) return { ...IDLE, running: true, phase: phaseOf(job), testStep: job.step ?? undefined, steps };
    return { ...IDLE, steps, summary: job.summary ?? '', error: job.status === 'failed' ? job.error ?? '' : null };
}

/** The plan as it is once the job is over; undefined when the caller left first, or the job gave way to another. */
function planAfter(client: QueryClient, coworkId: string, jobId: string, left: AbortSignal): Promise<PlanState | undefined> {
    return new Promise((resolve) => {
        let off = () => {};
        const end = (state?: PlanState) => { off(); resolve(state); };
        const look = () => {
            const state = client.getQueryData<PlanState>(coworkPlanKey(coworkId));
            if (state?.job && state.job.id !== jobId) end();
            else if (state?.job && !isMaking(state.job)) end(state.job.status === 'done' ? state : undefined);
        };
        off = client.getQueryCache().subscribe(look);
        left.addEventListener('abort', () => end(), { once: true });
        look();
    });
}

/** The making this screen is about: one it started, or one it saw running. */
function useFollowed(job: PlanJob | null): { followed: string | null; follow: (id: string | null) => void } {
    const [followed, follow] = useState<string | null>(null);
    // Found running (after a reload, from another place): its end is told here as well.
    if (job && isMaking(job) && followed !== job.id) follow(job.id);
    return { followed, follow };
}

export default function useCoworkPlanMaker(coworkId: string) {
    const client = useQueryClient();
    const plan = useCoworkPlanQuery(coworkId);
    const { stop } = useCoworkPlanActions(coworkId);
    const job = plan.data?.job?.kind === 'make' ? plan.data.job : null;
    const { followed, follow } = useFollowed(job);
    const [own, setOwn] = useState<PlanMaking | null>(null);
    const left = useRef<AbortController | null>(null);
    useEffect(() => {
        const control = new AbortController();
        left.current = control;
        return () => control.abort();
    }, [coworkId]);

    const start = useCallback(async (fromRuns = false, replaceId?: string): Promise<PlanState | undefined> => {
        setOwn({ ...IDLE, running: true, phase: 'thinking' });
        follow(null);
        try {
            const started = await startPlanMaking(coworkId, { fromRuns, replaceId });
            await client.cancelQueries({ queryKey: coworkPlanKey(coworkId) });
            if (started) client.setQueryData<PlanState>(coworkPlanKey(coworkId), (state) => (state ? { ...state, job: started } : state));
            void client.invalidateQueries({ queryKey: ['cowork'] });
            follow(started?.id ?? null);
            setOwn(null);
            return started && left.current && !left.current.signal.aborted ? await planAfter(client, coworkId, started.id, left.current.signal) : undefined;
        } catch (e) {
            setOwn({ ...IDLE, error: e instanceof Error ? e.message : '' });
            return undefined;
        }
    }, [coworkId, client, follow]);

    const making = own ?? (job && job.id === followed ? makingOf(job) : IDLE);
    return { making, start, stop: useCallback(() => stop.mutate(), [stop]), job: plan.data?.job ?? null };
}
