/**
 * Right after a new task is started: Cowork makes its steps and tests them once, nothing sent. That is a job of the
 * server (POST /api/cowork/:id/plan/make, ../../api/coworkPlanMake.ts), so it goes on whatever page is open; the home
 * only follows it (./CoworkHomeSetup.tsx). The task it follows is kept for this tab (./coworkHomeDraft.ts): after a
 * reload or a visit to another page the home finds it again, where it stands or how it ended.
 *
 * It never ends silently in "the AI does it each time". A task that was started to get steps (its `setup.steps` is
 * 'wanted', server usecases/coworkSetup.mts) waits when the set-up fails: the home then says why, with the sentence
 * and Try again, and a card under Needs you asks what to do. Only a task whose organisation has no fixed steps is the
 * AI's from the start, and its readback said so.
 */
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { startPlanMaking } from '@/api/coworkPlanMake';
import { isMaking, passedSetupTest } from '@/api/coworkState';
import { discardCoworkSetup } from '@/api/coworkTask';
import { coworkPlanKey, useCoworkPlanActions, useCoworkPlanQuery } from '@/api/queries/coworkPlan';
import { apiJson } from '@/api/typedRequest';
import type { OrbStep, PlanJob, PlanState, PlanningTestStep } from '@/api/coworkPlan.types';
import type { CoworkItem } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { errorMessage, errorStatus } from '@/utils/caughtError';
import { followedTask, keepFollowed, type FollowedTask } from './coworkHomeDraft';
import { stopRefusal } from './stopping';

export interface ReadyTask extends FollowedTask {
    /** A preview from a passing test of the current draft is ready for its owner's decision. */
    review?: boolean;
}

export interface TaskSetup extends ReadyTask {
    status: 'running' | 'ready' | 'failed' | 'stopped';
    phase: 'checking' | 'thinking' | 'drafted' | 'saving' | 'trying' | 'repairing';
    flow?: OrbStep[];
    apps?: string[] | null;
    step?: PlanningTestStep;
    /** When the making began; null while that is not known. */
    startedAt?: string | null;
    /** Why it ended without steps, as a sentence; '' when nothing more is known. */
    why?: string;
    /** The steps are there, and something in their test needs a look before they can be approved. */
    attention?: boolean;
    stopping?: boolean;
    removing?: boolean;
}

/** The task to set up: the new task itself, or just its id and name (it is then read first). */
export type TaskToSetUp = Pick<CoworkItem, 'id' | 'title'> & Partial<Pick<CoworkItem, 'setup' | 'enabledApps'>> & { sentence?: string };

/** Does the task wait for its steps? Read from the task itself when the caller did not hand its set-up in. */
async function wantsSteps(task: TaskToSetUp): Promise<boolean | null> {
    if (task.setup !== undefined) return task.setup?.steps === 'wanted' || task.setup?.steps === 'failed';
    try {
        const item = await apiJson<'GET /api/cowork/{id}', CoworkItem>('GET /api/cowork/{id}', { params: { id: task.id } });
        return item.setup?.steps === 'wanted' || item.setup?.steps === 'failed';
    } catch {
        return null;
    }
}

/** Start the making and read the plan again, so what it says now is about this making. */
export async function startMaking(client: QueryClient, id: string): Promise<void> {
    const started = await startPlanMaking(id);
    const queryKey = coworkPlanKey(id);
    await client.cancelQueries({ queryKey });
    if (started) client.setQueryData<PlanState>(queryKey, (state) => (state ? { ...state, job: started } : state));
    await client.invalidateQueries({ queryKey });
    void client.invalidateQueries({ queryKey: ['cowork', 'list'] });
}

const phaseOf = (job: PlanJob | null): TaskSetup['phase'] => (job?.phase && job.phase !== 'replaying' ? job.phase : 'thinking');

interface Begun { phase: 'checking' | 'thinking'; at: string; apps?: string[] | null }

/** The steps the making has so far, and the apps they use. */
function draftOf(job: PlanJob | null): Pick<TaskSetup, 'flow' | 'apps'> {
    if (!job?.steps?.length) return {};
    const flow = job.steps.map((s): OrbStep => ({ ...s, app: s.app ?? null }));
    return { flow, apps: flow.flatMap((s) => (s.app ? [s.app] : [])) };
}

/** Where the making stands, as the plan says it. */
function fromPlan(plan: PlanState, job: PlanJob | null): Pick<TaskSetup, 'status' | 'phase' | 'step' | 'why' | 'attention' | 'review'> {
    if (isMaking(job)) return { status: 'running', phase: phaseOf(job), step: job?.phase === 'trying' ? job.step ?? undefined : undefined };
    if (job?.status === 'stopped') return { status: 'stopped', phase: 'thinking' };
    if (job?.status === 'failed') return { status: 'failed', phase: 'thinking', why: job.error ?? '' };
    return { status: 'ready', phase: 'thinking', attention: !!plan.tried?.blocksApproval, review: !!plan.triedResult && passedSetupTest(plan) };
}

/** Where the set-up of the followed task stands, from what this screen started and what the plan says. */
function setupOf(task: FollowedTask, { begun, refused, plan, readError }: { begun: Begun | null; refused: string | null; plan: PlanState | undefined; readError: boolean }): TaskSetup {
    if (begun) return { ...task, status: 'running', phase: begun.phase, apps: begun.apps, startedAt: begun.at };
    if (refused !== null) return { ...task, status: 'failed', phase: 'thinking', why: refused };
    if (!plan) return readError ? { ...task, status: 'failed', phase: 'thinking', why: '' } : { ...task, status: 'running', phase: 'checking' };
    const job = plan.job?.kind === 'make' ? plan.job : null;
    return { ...task, ...draftOf(job), startedAt: job?.startedAt ?? null, ...fromPlan(plan, job) };
}

/** Nothing of it is left to follow: its steps were approved meanwhile, or the assignment is gone. */
function isSettledElsewhere(plan: PlanState | undefined, error: Error | null): boolean {
    const status = errorStatus(error);
    if (status === 404 || status === 403) return true;
    return !!plan?.approved && plan.upToDate && !isMaking(plan.job);
}

/** Says once that the set-up of a task is over, when this screen saw it going on (not for one that ended elsewhere). */
function useSettled(setup: TaskSetup | null, onReady: (task: ReadyTask) => void) {
    const seen = useRef('');
    const ready = useEffectEvent(onReady);
    const id = setup?.id ?? '';
    const status = setup?.status;
    const waiting = status === 'running' && setup?.phase !== 'checking';
    useEffect(() => {
        if (waiting) seen.current = id;
        if (status === 'running' || !id || seen.current !== id) return;
        seen.current = '';
        if (status === 'ready' && setup) ready(setup);
    }, [id, status, waiting, setup]);
}

/** Why a Stop did not stop the making, said while that making goes on. */
const stopErrorOf = (error: Error | null, setup: TaskSetup | null, t: TranslateFn): string | null => (error && setup?.status === 'running' ? stopRefusal(error, t) : null);

export default function useTaskSetup(onReady: (task: ReadyTask) => void, { keep = true }: { keep?: boolean } = {}) {
    const client = useQueryClient();
    const { t } = useTranslation();
    const [task, setTask] = useState<FollowedTask | null>(() => (keep ? followedTask() : null));
    const [begun, setBegun] = useState<Begun | null>(null);
    const [refused, setRefused] = useState<string | null>(null);
    const plan = useCoworkPlanQuery(task?.id ?? null);
    const { stop } = useCoworkPlanActions(task?.id ?? '');
    const remove = useMutation({
        mutationFn: discardCoworkSetup,
        onSettled: () => client.invalidateQueries({ queryKey: ['cowork'] }),
    });
    const current = useRef('');
    const forgetStop = stop.reset;

    const follow = useCallback((next: FollowedTask | null) => {
        current.current = next?.id ?? '';
        forgetStop();
        if (keep) keepFollowed(next);
        setTask(next);
        setBegun(null);
        setRefused(null);
    }, [keep, forgetStop]);

    const begin = useCallback(async (next: TaskToSetUp) => {
        const followed = { id: next.id, title: next.title, sentence: next.sentence ?? '' };
        const still = () => current.current === next.id;
        const at = new Date().toISOString();
        follow(followed);
        setBegun({ phase: 'checking', at, apps: next.enabledApps });
        const wanted = await wantsSteps(next);
        if (wanted !== true) {
            // Nothing to make (the AI does the work every run), or it could not be read: its own page says the rest.
            void client.invalidateQueries({ queryKey: ['cowork'] });
            if (!still()) return;
            follow(null);
            onReady(followed);
            return;
        }
        if (still()) setBegun({ phase: 'thinking', at, apps: next.enabledApps });
        try {
            await startMaking(client, next.id);
        } catch (e) {
            if (still()) setRefused(errorMessage(e) ?? '');
        } finally {
            if (still()) setBegun(null);
        }
    }, [client, follow, onReady]);

    const settled = !begun && isSettledElsewhere(plan.data, plan.error);
    useEffect(() => { if (settled) follow(null); }, [settled, follow]);

    const setup = task && !settled ? { ...setupOf(task, { begun, refused, plan: plan.data, readError: !!plan.error }), stopping: stop.isPending, removing: remove.isPending } : null;
    useSettled(setup, onReady);

    return {
        setup,
        begin,
        stop: () => stop.mutate(),
        /** Why the last Stop did not stop the making, while it goes on; null when it did, or none was pressed. */
        stopError: stopErrorOf(stop.error, setup, t),
        /** Make the steps once more, after it failed or was stopped. */
        again: () => { if (task) void begin({ ...task, setup: undefined }); },
        /** No longer follow it here: the making goes on, and the list shows it. */
        dismiss: () => follow(null),
        /** Delete the assignment that has no steps (it never ran); its sentence goes back to the box. */
        remove: () => { if (task) remove.mutate(task.id, { onSuccess: () => follow(null) }); },
        removeError: remove.error ? t('cowork_routines.test.changed', 'Bee could not replace the previous test. Check the assignment before trying again.') : null,
    };
}
