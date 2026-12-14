/**
 * Step 3 of "New assignment" (./NewAssignment.tsx): create the assignment so that nothing runs for real yet, test it
 * once, show what the test produced, and only then "Turn on".
 *
 *   - With fixed steps (the organisation has automations): created held for its steps (setup.steps, server
 *     usecases/coworkSetup.mts), Cowork makes the steps and tries them once with nothing sent, as a job of the server
 *     that this page follows on the plan (api/queries/coworkPlan.ts), and "Turn on" approves exactly the steps that
 *     were tested (their fingerprint).
 * A live assignment goes straight from review to an explicit start, never through this hook.
 *
 * A test that did not work can be done again on the same assignment; with another description it is created anew, and
 * the one before it, which never ran, goes.
 */
import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { stopCowork } from '@/api/coworkApi';
import { approveCoworkPlan } from '@/api/coworkPlanApi';
import { isMaking, isTesting, passedSetupTest } from '@/api/coworkState';
import { useCoworkPlanQuery } from '@/api/queries/coworkPlan';
import { discardCoworkSetup } from '@/api/coworkTask';
import type { CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import type { PlanState, PlanningTestStep } from '@/api/coworkPlan.types';
import { useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { stopRefusal } from '../stopping';
import { startMaking } from '../useTaskSetup';
import { createError, SavedAssignment, useConfirmedCreate } from '../useConfirmedCreate';

export type TestPhase =
    | { phase: 'idle' }
    | { phase: 'creating' }
    | { phase: 'setting_up'; id: string }
    | { phase: 'testing'; id: string; step?: PlanningTestStep }
    | { phase: 'tested'; id: string; plan: PlanState }
    | { phase: 'stopped'; id: string }
    | { phase: 'failed'; id: string | null; message: string; retained?: boolean };

type Payload = CoworkPayload | CoworkTriggerPayload;
export interface AssignmentTestOptions {
    /** The words a failure falls back on (already translated). */
    fallback: string;
    /** The held assignment can now be found under Assignments. */
    onSaved?: () => void;
    /** Inspect an earlier confirmation without making, testing or approving its steps. */
    onExisting?: (id: string) => void;
    /** The assignment is on: open its page. */
    onTurnedOn: (id: string) => void;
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

function useTurnOn(state: TestPhase, { fallback, onTurnedOn }: AssignmentTestOptions) {
    const client = useQueryClient();
    const [turningOn, setTurningOn] = useState(false);
    const [turnOnError, setTurnOnError] = useState<string | null>(null);
    const turnOn = useCallback(async () => {
        setTurningOn(true);
        setTurnOnError(null);
        try {
            if (state.phase !== 'tested' || !passedSetupTest(state.plan)) return;
            const fingerprint = state.plan.draft?.fingerprint;
            if (!fingerprint) throw new Error(fallback);
            const id = state.id;
            await approveCoworkPlan(id, fingerprint);
            await client.invalidateQueries({ queryKey: ['cowork'] });
            onTurnedOn(id);
        } catch (err) {
            setTurnOnError(messageOf(err, fallback));
        } finally {
            setTurningOn(false);
        }
    }, [state, client, fallback, onTurnedOn]);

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
type Step = { at: 'idle' | 'creating' | 'starting' | 'following' } | { at: 'refused' | 'retained'; message: string };

export default function useAssignmentTest(options: AssignmentTestOptions) {
    const { fallback, onSaved, onExisting } = options;
    const { t } = useTranslation();
    const client = useQueryClient();
    const [created, setCreated] = useState<string | null>(null);
    const { save } = useConfirmedCreate();
    const [step, setStep] = useState<Step>({ at: 'idle' });
    const busy = useRef(false);
    const plan = useCoworkPlanQuery(step.at === 'following' ? created : null);
    const { stop, stopping, stopError, clearStopError } = useStopTest(created);

    /** Make and try its steps: also a second time, on the same assignment. */
    const test = useCallback(async (id: string) => {
        clearStopError();
        setStep({ at: 'starting' });
        try {
            await startMaking(client, id);
            setStep({ at: 'following' });
        } catch (err) {
            setStep({ at: 'refused', message: messageOf(err, fallback) });
        } finally {
            void client.invalidateQueries({ queryKey: ['cowork', 'list'] });
        }
    }, [client, fallback, clearStopError]);

    /** Only held assignments have a test. Never create an active item and try to pause it afterwards. */
    const start = useCallback(async (payload: Payload) => {
        if (busy.current || !payload.setup?.steps) return;
        busy.current = true;
        setStep({ at: 'creating' });
        try {
            if (created) {
                try {
                    await discardCoworkSetup(created);
                } catch {
                    setStep({ at: 'retained', message: t('cowork_routines.test.changed', 'Bee could not replace the previous test. Check the assignment before trying again.') });
                    return;
                } finally {
                    void client.invalidateQueries({ queryKey: ['cowork'] });
                }
            }
            setCreated(null);
            const next = (await save(payload)).id;
            setCreated(next);
            onSaved?.();
            await test(next);
        } catch (err) {
            if (err instanceof SavedAssignment) {
                setCreated(err.id);
                setStep({ at: 'retained', message: err.message });
                onExisting?.(err.id);
            } else setStep({ at: 'refused', message: createError(err, t, fallback) });
        } finally {
            busy.current = false;
        }
    }, [created, fallback, onSaved, onExisting, test, client, t, save]);

    const state = phaseOf({ step, created, plan: plan.data, planError: plan.error, fallback });
    const { turnOn, turningOn, turnOnError } = useTurnOn(state, options);

    return {
        state, start, turnOn, turningOn, turnOnError: state.phase === 'creating' ? null : turnOnError,
        /** The same assignment once more, after a test that failed or was stopped; nothing to repeat before it exists. */
        again: created && step.at !== 'retained' ? () => { void test(created); } : null,
        stop, stopping, stopError,
        /** Back to the description or the review: what is shown of this test is over. */
        reset: () => { clearStopError(); setStep({ at: 'idle' }); },
    };
}

function phaseOf({ step, created, plan, planError, fallback }: {
    step: Step; created: string | null; plan: PlanState | undefined; planError: Error | null; fallback: string;
}): TestPhase {
    if (step.at === 'idle' || step.at === 'creating') return { phase: step.at };
    if (step.at === 'retained') return { phase: 'failed', id: created, message: step.message, retained: true };
    if (step.at === 'refused') return { phase: 'failed', id: created, message: step.message };
    if (!created) return { phase: 'creating' };
    if (step.at === 'starting') return { phase: 'setting_up', id: created };
    return planPhase(created, plan, planError, fallback);
}
