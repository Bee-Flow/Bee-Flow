/**
 * Step 3 of "New assignment" (./NewAssignment.tsx): create the assignment so that nothing runs for real yet, test it
 * once, show what the test produced, and only then "Turn on".
 *
 *   - With fixed steps (the organisation has automations): created held for its steps (setup.steps, server
 *     usecases/coworkSetup.mts), Cowork makes the steps and tries them once with nothing sent, as a job of the server
 *     that this page follows on the plan (api/queries/coworkPlan.ts), and "Turn on" approves exactly the steps that
 *     were tested (their fingerprint).
 *   - Without fixed steps the AI does the work every run, and there is no dry run: the assignment is created paused and
 *     runs once now, for real (the page says so before the member starts it); "Turn on" resumes it.
 *   - An assignment that starts on a new e-mail cannot be run by hand: it is created when turned on.
 *
 * A test that did not work can be done again on the same assignment; with another description it is created anew, and
 * the one before it, which never ran, goes.
 */
import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createCowork, runCoworkNow, stopCowork, toggleCowork } from '@/api/coworkApi';
import { approveCoworkPlan } from '@/api/coworkPlanApi';
import { isMaking, isTesting } from '@/api/coworkState';
import { useCoworkPlanQuery } from '@/api/queries/coworkPlan';
import { useCoworkRunResult } from '@/api/queries/coworkReads';
import { apiJson } from '@/api/typedRequest';
import type { CoworkPayload, CoworkRun, CoworkTriggerPayload } from '@/api/cowork.types';
import type { PlanState, PlanningTestStep } from '@/api/coworkPlan.types';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { isClockPayload } from '../coworkConfirmModel';
import { stopRefusal } from '../stopping';
import { startMaking } from '../useTaskSetup';

export type TestPhase =
    | { phase: 'idle' }
    | { phase: 'creating' }
    | { phase: 'setting_up'; id: string }
    | { phase: 'testing'; id: string; step?: PlanningTestStep }
    | { phase: 'tested'; id: string; plan: PlanState }
    | { phase: 'running'; id: string }
    | { phase: 'ran'; id: string; run: CoworkRun }
    | { phase: 'stopped'; id: string }
    | { phase: 'untestable' }
    | { phase: 'failed'; id: string | null; message: string };

type Payload = CoworkPayload | CoworkTriggerPayload;
/** How the assignment is tested: its steps are made and tried, or it runs once for real. */
type Way = 'steps' | 'once';

/** The assignment this page created, and how it is tested. */
interface Created { id: string; way: Way }

export interface AssignmentTestOptions {
    /** The words a failure falls back on (already translated). */
    fallback: string;
    /** The assignment is on: open its page. */
    onTurnedOn: (id: string) => void;
}

/** The payload of a test run: nothing starts by itself before the member turned it on. */
function quietPayload(payload: CoworkPayload): CoworkPayload {
    const rest = { ...payload };
    delete rest.startNow;
    return rest;
}

/** Create it; without fixed steps it is paused first, so the clock does not start it before the test was seen. */
async function create(payload: Payload, way: Way): Promise<string> {
    if (way === 'steps' || !isClockPayload(payload)) return (await createCowork(payload)).id;
    const { id } = await createCowork(quietPayload(payload));
    await toggleCowork(id);
    return id;
}

/** Where a test of fixed steps stands, as the plan says it. */
function planPhase(id: string, plan: PlanState | undefined, readError: Error | null, fallback: string): TestPhase {
    if (!plan) return readError ? { phase: 'failed', id, message: messageOf(readError, fallback) } : { phase: 'setting_up', id };
    const job = plan.job;
    if (isMaking(job)) return job?.phase === 'trying' ? { phase: 'testing', id, step: job.step ?? undefined } : { phase: 'setting_up', id };
    if (isTesting(plan)) return { phase: 'testing', id };
    if (job?.status === 'stopped') return { phase: 'stopped', id };
    if (job?.status === 'failed') return { phase: 'failed', id, message: job.error || fallback };
    return { phase: 'tested', id, plan };
}

/** "Turn on": approve the tested steps, resume the assignment that ran once, or create the one that starts on mail. */
function useTurnOn(state: TestPhase, pending: { current: CoworkTriggerPayload | null }, { fallback, onTurnedOn }: AssignmentTestOptions) {
    const client = useQueryClient();
    const [turningOn, setTurningOn] = useState(false);
    const [turnOnError, setTurnOnError] = useState<string | null>(null);
    const turnOn = useCallback(async () => {
        setTurningOn(true);
        setTurnOnError(null);
        try {
            let id: string;
            if (state.phase === 'tested') {
                const fingerprint = state.plan.draft?.fingerprint;
                if (!fingerprint) throw new Error(fallback);
                await approveCoworkPlan(state.id, fingerprint);
                id = state.id;
            } else if (state.phase === 'ran') {
                await toggleCowork(state.id);
                id = state.id;
            } else if (state.phase === 'untestable' && pending.current) {
                id = (await createCowork(pending.current)).id;
            } else {
                return;
            }
            await client.invalidateQueries({ queryKey: ['cowork'] });
            onTurnedOn(id);
        } catch (err) {
            setTurnOnError(messageOf(err, fallback));
        } finally {
            setTurningOn(false);
        }
    }, [state, pending, client, fallback, onTurnedOn]);

    return { turnOn, turningOn, turnOnError };
}

/**
 * Stop, while the test goes on: a Stop the server refuses is said (a sentence beside the test) and the test stays shown
 * as it is, since it did not stop; a Stop that works lets the plan or the run say that it stopped.
 */
function useStopTest(id: string | null) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const [stopping, setStopping] = useState(false);
    const [stopError, setStopError] = useState<string | null>(null);
    const stop = useCallback(async () => {
        if (!id) return;
        setStopping(true);
        setStopError(null);
        try {
            await stopCowork(id);
        } catch (err) {
            setStopError(stopRefusal(err, t));
        } finally {
            setStopping(false);
            void client.invalidateQueries({ queryKey: ['cowork'] });
        }
    }, [id, client, t]);
    const clearStopError = useCallback(() => setStopError(null), []);
    return { stop, stopping, stopError, clearStopError };
}

/** What is on its way to the server, or was refused by it, before the plan or the run can say where it stands. */
type Step = { at: 'idle' | 'creating' | 'starting' | 'following' | 'untestable' } | { at: 'refused'; message: string };

export default function useAssignmentTest(options: AssignmentTestOptions) {
    const { fallback } = options;
    const client = useQueryClient();
    const [created, setCreated] = useState<Created | null>(null);
    const [step, setStep] = useState<Step>({ at: 'idle' });
    const pending = useRef<CoworkTriggerPayload | null>(null);
    const following = step.at === 'following' ? created : null;
    const plan = useCoworkPlanQuery(following?.way === 'steps' ? following.id : null);
    const result = useCoworkRunResult(following?.way === 'once' ? following.id : null);
    const { stop, stopping, stopError, clearStopError } = useStopTest(created?.id ?? null);

    /** Make and try its steps, or run it once: also a second time, on the same assignment. */
    const test = useCallback(async ({ id, way }: Created) => {
        clearStopError();
        setStep({ at: 'starting' });
        try {
            if (way === 'steps') await startMaking(client, id);
            else {
                client.removeQueries({ queryKey: ['cowork', 'run-result', id] });
                await runCoworkNow(id);
            }
            setStep({ at: 'following' });
        } catch (err) {
            setStep({ at: 'refused', message: messageOf(err, fallback) });
        } finally {
            void client.invalidateQueries({ queryKey: ['cowork', 'list'] });
        }
    }, [client, fallback, clearStopError]);

    /** Create and test. `steps`: the organisation has fixed steps and this assignment gets them. */
    const start = useCallback(async (payload: Payload, steps: boolean) => {
        if (!steps && !isClockPayload(payload)) {
            pending.current = payload;
            setStep({ at: 'untestable' });
            return;
        }
        setStep({ at: 'creating' });
        try {
            if (created) await apiJson('DELETE /api/cowork/{id}', { params: { id: created.id } }).catch(() => null);
            setCreated(null);
            const way: Way = steps ? 'steps' : 'once';
            const next = { id: await create(payload, way), way };
            setCreated(next);
            await test(next);
        } catch (err) {
            setStep({ at: 'refused', message: messageOf(err, fallback) });
        }
    }, [created, fallback, test]);

    const state = phaseOf({ step, created, plan: plan.data, planError: plan.error, result, fallback });
    const { turnOn, turningOn, turnOnError } = useTurnOn(state, pending, options);

    return {
        state, start, turnOn, turningOn, turnOnError: state.phase === 'creating' ? null : turnOnError,
        /** The same assignment once more, after a test that failed or was stopped; nothing to repeat before it exists. */
        again: created ? () => { void test(created); } : null,
        stop, stopping, stopError,
        /** Back to the description or the review: what is shown of this test is over. */
        reset: () => { clearStopError(); setStep({ at: 'idle' }); },
    };
}

function phaseOf({ step, created, plan, planError, result, fallback }: {
    step: Step; created: Created | null; plan: PlanState | undefined; planError: Error | null; result: ReturnType<typeof useCoworkRunResult>; fallback: string;
}): TestPhase {
    if (step.at === 'idle' || step.at === 'untestable' || step.at === 'creating') return { phase: step.at };
    if (step.at === 'refused') return { phase: 'failed', id: created?.id ?? null, message: step.message };
    if (!created) return { phase: 'creating' };
    const { id, way } = created;
    if (step.at === 'starting') return { phase: way === 'steps' ? 'setting_up' : 'running', id };
    if (way === 'steps') return planPhase(id, plan, planError, fallback);
    if (result.run && result.over) return { phase: 'ran', id, run: result.run };
    return result.error ? { phase: 'failed', id, message: messageOf(result.error, fallback) } : { phase: 'running', id };
}
