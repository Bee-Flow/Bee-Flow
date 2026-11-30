/**
 * Step 3 of "New assignment" (./NewAssignment.tsx): create the assignment so that nothing runs for real yet, test it
 * once, show what the test produced, and only then "Turn on".
 *
 *   - With fixed steps (the organisation has automations): created held for its steps (setup.steps, server
 *     usecases/coworkSetup.mts), Cowork drafts the steps and tries them once with nothing sent (POST …/plan/make),
 *     and "Turn on" approves exactly the steps that were tested (their fingerprint).
 *   - Without fixed steps the AI does the work every run, and there is no dry run: the assignment is created paused and
 *     runs once now, for real (the page says so before the member starts it); "Turn on" resumes it.
 *   - An assignment that starts on a new e-mail cannot be run by hand: it is created when turned on.
 *
 * The backend is Cowork 2.0's as it was; only the order on screen is new.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createCowork, listCoworkRuns, runCoworkNow, toggleCowork } from '@/api/coworkApi';
import { makeCoworkPlan } from '@/api/coworkPlanMake';
import { approveCoworkPlan, getCoworkPlan } from '@/api/coworkPlanApi';
import type { CoworkItem, CoworkPayload, CoworkRun, CoworkTriggerPayload } from '@/api/cowork.types';
import type { PlanState, PlanningTestStep } from '@/api/coworkPlan.types';
import { messageOf } from '@/utils/caughtError';
import { isClockPayload } from '../coworkConfirmModel';

export type TestPhase =
    | { phase: 'idle' }
    | { phase: 'creating' }
    | { phase: 'setting_up'; id: string }
    | { phase: 'testing'; id: string; step?: PlanningTestStep }
    | { phase: 'tested'; id: string; plan: PlanState }
    | { phase: 'running'; id: string }
    | { phase: 'ran'; id: string; run: CoworkRun }
    | { phase: 'untestable' }
    | { phase: 'failed'; id: string | null; message: string };

/** How often the run of a test without fixed steps is read again while it goes on. */
const RUN_POLL_MS = 2500;

/** The payload without "start right away": a test decides when it runs. */
function quietPayload(payload: CoworkPayload): CoworkPayload {
    const quiet = { ...payload };
    delete quiet.startNow;
    return quiet;
}

/** The newest run of a test without fixed steps, read again until it is over. */
function useTestRun(id: string | null) {
    return useQuery<CoworkRun | null, Error>({
        queryKey: ['cowork', 'assignment-test-run', id ?? ''],
        enabled: !!id,
        queryFn: async () => (await listCoworkRuns(id as string, { limit: 1 })).runs[0] ?? null,
        refetchInterval: (query) => (query.state.data && query.state.data.status !== 'running' ? false : RUN_POLL_MS),
        staleTime: 0,
        retry: false,
    });
}

/** What makes a test fail before it produced anything: the server's sentence, or the plain fallback. */
function failure(err: unknown, id: string | null, fallback: string): TestPhase {
    return { phase: 'failed', id, message: messageOf(err, fallback) };
}

export interface AssignmentTestOptions {
    /** The words a failure falls back on (already translated). */
    fallback: string;
    /** The assignment is on: open its page. */
    onTurnedOn: (id: string) => void;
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

export default function useAssignmentTest({ fallback, onTurnedOn }: AssignmentTestOptions) {
    const client = useQueryClient();
    const [state, setState] = useState<TestPhase>({ phase: 'idle' });
    const running = useRef<AbortController | null>(null);
    const pending = useRef<CoworkTriggerPayload | null>(null);
    useEffect(() => () => running.current?.abort(), []);

    const testRun = useTestRun(state.phase === 'running' ? state.id : null);
    const run = testRun.data;
    // The run of the test is over: its result is what the page shows (state from a newer read, set while rendering).
    if (state.phase === 'running' && run && run.status !== 'running') setState({ phase: 'ran', id: state.id, run });

    const testWithSteps = useCallback(async (payload: CoworkPayload | CoworkTriggerPayload) => {
        const control = new AbortController();
        running.current = control;
        let created: CoworkItem | null = null;
        try {
            created = await createCowork(payload);
            const id = created.id;
            setState({ phase: 'setting_up', id });
            const outcome = await makeCoworkPlan(id, {
                signal: control.signal,
                onProgress: (p) => { if (p.phase === 'trying') setState({ phase: 'testing', id, step: p.step }); },
            });
            if (control.signal.aborted) return;
            if (outcome.error !== null) { setState({ phase: 'failed', id, message: outcome.error || fallback }); return; }
            setState({ phase: 'tested', id, plan: await getCoworkPlan(id) });
        } catch (err) {
            if (!control.signal.aborted) setState(failure(err, created?.id ?? null, fallback));
        } finally {
            void client.invalidateQueries({ queryKey: ['cowork'] });
        }
    }, [client, fallback]);

    const testOnce = useCallback(async (payload: CoworkPayload) => {
        let created: CoworkItem | null = null;
        try {
            created = await createCowork(quietPayload(payload));
            // Paused first: the clock does not start it before the member has seen the test.
            await toggleCowork(created.id);
            await runCoworkNow(created.id);
            setState({ phase: 'running', id: created.id });
        } catch (err) {
            setState(failure(err, created?.id ?? null, fallback));
        } finally {
            void client.invalidateQueries({ queryKey: ['cowork'] });
        }
    }, [client, fallback]);

    /** Create and test. `steps`: the organisation has fixed steps and this assignment gets them. */
    const start = useCallback((payload: CoworkPayload | CoworkTriggerPayload, steps: boolean) => {
        if (steps) {
            setState({ phase: 'creating' });
            void testWithSteps(payload);
        } else if (isClockPayload(payload)) {
            setState({ phase: 'creating' });
            void testOnce(payload);
        } else {
            pending.current = payload;
            setState({ phase: 'untestable' });
        }
    }, [testWithSteps, testOnce]);

    const { turnOn, turningOn, turnOnError } = useTurnOn(state, pending, { fallback, onTurnedOn });

    return { state, start, turnOn, turningOn, turnOnError: state.phase === 'creating' ? null : turnOnError, runError: testRun.error };
}
