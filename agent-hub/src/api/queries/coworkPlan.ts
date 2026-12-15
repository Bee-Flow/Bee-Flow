// The plan of one Cowork item: its read, the three things its owner can do with it, and the
// automations a plan can be made from.

import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isMaking, isPlanBusy, isTesting } from '../coworkState';
import { stopCowork } from '../coworkApi';
import { approveCoworkPlan, attachCoworkPlan, getCoworkPlan, getCoworkPlanTry, getCoworkRunTrace, removeCoworkPlan, startCoworkPlanTry } from '../coworkPlanApi';
import type { PlanRunTrace, PlanState, PlanTryStart, PlanTryState } from '../coworkPlan.types';

/** Where the plan of an item is kept: what replaces it (an approval, a plan Cowork just made) writes here. */
export const coworkPlanKey = (coworkId: string) => ['cowork', 'plan', coworkId] as const;
const planKey = coworkPlanKey;

/** What waits for the owner (an approval, a first test) follows from the plan and its try-out: read it again when they change. */
const COWORK_NEEDS_KEY = ['cowork', 'needs-you'] as const;

/**
 * How often the plan is read again while its steps are being made, and while a test of them runs. Both always end: the
 * server closes a making whose server stopped, and a test nobody can be running any more.
 */
const MAKING_POLL_MS = 1500;
const TESTING_POLL_MS = 3000;

/** A read that failed for a moment (the network, a restart) is tried again; a refusal (4xx) is not. */
function retryRead(count: number, error: Error): boolean {
    const status = (error as Error & { status?: number }).status;
    return count < 3 && !(typeof status === 'number' && status >= 400 && status < 500);
}
const retryDelay = (attempt: number) => Math.min(8000, 1000 * 2 ** attempt);

/** Everything Cowork shows besides the plan of this item: the item, the list, Needs you, its changes, its runs. */
const besidePlan = (coworkId: string) => ({
    queryKey: ['cowork'],
    predicate: ({ queryKey }: { queryKey: readonly unknown[] }) => !(queryKey[1] === 'plan' && queryKey[2] === coworkId),
});

/**
 * The plan of an item, with the making of its steps and their test. It is read again while either is on the go, whoever
 * started it and wherever; when that ends, everything else Cowork shows is read again too. Its `error` is worth showing:
 * without the steps a page must not act as if the assignment had none.
 */
/** Something of the plan is not what it was: what else shows it (the item, Needs you, the changes) is read again. */
function movedOn(before: PlanState | undefined, now: PlanState): boolean {
    if (!before) return false;
    const known = (state: PlanState) => JSON.stringify([state.automationId, state.draft?.fingerprint, state.approved?.version, state.upToDate, state.stale ?? false, state.tried?.status]);
    return (isPlanBusy(before) && !isPlanBusy(now)) || known(before) !== known(now);
}

/**
 * At rest it is read now and then, and when the reader comes back to the window: approved, tested or made again in
 * another tab, or by Bee herself, shows here too.
 */
export const QUIET_PLAN_POLL_MS = 20_000;

export function useCoworkPlanQuery(coworkId: string | null | undefined) {
    const client = useQueryClient();
    return useQuery<PlanState, Error>({
        queryKey: planKey(coworkId ?? ''),
        enabled: !!coworkId,
        queryFn: async () => {
            const before = client.getQueryData<PlanState>(planKey(coworkId ?? ''));
            const state = await getCoworkPlan(coworkId as string);
            if (movedOn(before, state)) void client.invalidateQueries(besidePlan(coworkId ?? ''));
            return state;
        },
        staleTime: 0,
        retry: retryRead,
        retryDelay,
        refetchInterval: ({ state: { data } }) => (isMaking(data?.job) ? MAKING_POLL_MS : isTesting(data) ? TESTING_POLL_MS : data ? QUIET_PLAN_POLL_MS : false),
        refetchOnWindowFocus: 'always',
    });
}

/** What a plan's owner can do. Each answer is the plan as it then is, and replaces what the card shows. */
export function useCoworkPlanActions(coworkId: string) {
    const client = useQueryClient();
    const show = (state: PlanState) => {
        client.setQueryData(planKey(coworkId), state);
        // An approval puts an assignment on, a removal ends its steps: the item and the list say so too.
        void client.invalidateQueries(besidePlan(coworkId));
    };
    // Refused: what was decided on is not how it stands any more (another tab), so it is read again.
    const refused = () => client.invalidateQueries({ queryKey: ['cowork'] });
    const approve = useMutation<PlanState, Error, string>({ mutationFn: (fingerprint) => approveCoworkPlan(coworkId, fingerprint), onSuccess: show, onError: refused });
    const attach = useMutation<PlanState, Error, string>({ mutationFn: (automationId) => attachCoworkPlan(coworkId, automationId), onSuccess: show });
    const remove = useMutation<PlanState, Error, void>({ mutationFn: () => removeCoworkPlan(coworkId), onSuccess: show });
    /** Stop what is on the go: the making of the steps, their test, or the run. */
    const stop = useMutation<{ stopped: boolean }, Error, void>({ mutationFn: () => stopCowork(coworkId), onSettled: () => client.invalidateQueries({ queryKey: ['cowork'] }) });
    return { approve, attach, remove, stop };
}

/** How often a try-out that is still going is read again. */
const TRY_POLL_MS = 1200;

/**
 * "Try it first": start a try-out of the item's plan and follow it until it is over. `started` is the try-out this
 * screen started (with the fingerprint of the plan it tries), `state` how it is going; the read repeats while it runs.
 * Once it is over the plan is read again: how it was tested, and what that test produced, are the plan's to say.
 * `runningTryId`: a test that runs already (`PlanState.tried.tryId` while it runs), which this screen did not start but
 * follows as well: after a reload, from a card, or started by Cowork itself.
 */
export function useCoworkPlanTry(coworkId: string, runningTryId: string | null = null) {
    const client = useQueryClient();
    // The plan is read again as the try-out starts: its record says "running" then, so an older verdict is not shown as this one's.
    const start = useMutation<PlanTryStart, Error, void>({
        mutationFn: () => startCoworkPlanTry(coworkId),
        onSuccess: () => { void client.invalidateQueries({ queryKey: planKey(coworkId) }); },
    });
    const started = start.data ?? null;
    // The test this screen started, until another one runs.
    const tryId = runningTryId ?? started?.tryId ?? null;
    const follow = useQuery<PlanTryState, Error>({
        queryKey: ['cowork', 'plan-try', coworkId, tryId ?? ''],
        enabled: !!tryId,
        queryFn: async () => {
            const state = await getCoworkPlanTry(coworkId, tryId as string);
            if (state.done) {
                void client.invalidateQueries({ queryKey: planKey(coworkId) });
                void client.invalidateQueries({ queryKey: COWORK_NEEDS_KEY });
            }
            return state;
        },
        refetchInterval: (query) => (query.state.data?.done || query.state.error ? false : TRY_POLL_MS),
        staleTime: 0,
        retry: retryRead,
        retryDelay,
    });
    // Following it failed for good: the screen stops saying "testing" (the plan, read again, says how the try-out
    // ended; the server closes it on that read), and says what went wrong instead.
    useEffect(() => {
        if (follow.error) {
            void client.invalidateQueries({ queryKey: planKey(coworkId) });
            void client.invalidateQueries({ queryKey: COWORK_NEEDS_KEY });
        }
    }, [follow.error, client, coworkId]);
    return { start, started, state: follow.error ? null : follow.data ?? null, error: start.error ?? follow.error ?? null };
}

/** A test that is over, step by step, to say where it stopped: after a reload, and wherever it was made. */
export function useCoworkPlanTryResult(coworkId: string, tryId: string | null): PlanTryState | null {
    const read = useQuery<PlanTryState, Error>({
        queryKey: ['cowork', 'plan-try', coworkId, tryId ?? ''],
        enabled: !!tryId,
        queryFn: () => getCoworkPlanTry(coworkId, tryId as string),
        staleTime: Infinity,
        retry: false,
    });
    return read.data?.done ? read.data : null;
}

/** How often the steps of a run that is still going are read again. */
const TRACE_POLL_MS = 2500;

/** A closed history row can use a cached explanation without fetching every run. */
export function useCoworkRunTrace(coworkId: string, runId: string, active = true) {
    return useQuery<PlanRunTrace, Error>({
        queryKey: ['cowork', 'run-trace', coworkId, runId],
        enabled: !!runId && active,
        queryFn: () => getCoworkRunTrace(coworkId, runId),
        refetchInterval: (query) => (query.state.data && !query.state.data.done ? TRACE_POLL_MS : false),
        staleTime: 30_000,
        retry: false,
    });
}

