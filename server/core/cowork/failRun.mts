/**
 * A Cowork run that failed, of any kind (core/aiTaskRunner.js, ./agentScheduleRun.js, ./planRun.mts): mark the error, keep
 * the schedule moving, and tell the owner.
 */

import { createRequire } from 'node:module';
import { failureNotice } from './failureNotice.mts';
import { isAiUnavailable } from './aiUnavailable.mts';
import { NEUTRAL_ENDS, runCodeOf, type RunCode } from './runCodes.mts';
import { RunTakenOverError } from './runDeadline.mts';
import { endOneOff, isRepeating } from './runShared.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log') as { info: (m: string) => void };
const { bestEffort } = nodeRequire('../../utils/bestEffort') as { bestEffort: (label: string, err: unknown) => void };

interface FailedTask { id: string; userId: string; title?: string | null; repeatInterval?: string | null; daysOfWeek?: readonly string[] | null; nextRunAt?: string | null }
type Closing = { runId?: string | null; outcome?: { kind: string } | null; [key: string]: unknown };

export interface FailStore {
    advanceSchedule: (id: string, from?: string | null, interval?: string | null, days?: readonly string[] | null) => Promise<unknown>;
    finishOneOff?: (id: string) => Promise<unknown>;
    passMoment?: (id: string) => Promise<unknown>;
    updateTask: (id: string, updates: { isActive: boolean }) => Promise<unknown>;
    /** Answers false when the run was closed before, and then nothing was written. */
    markError: (id: string, err: Error, close?: Closing) => Promise<unknown>;
}

/**
 * What a failed run does to the item's clock. Still advance on error (don't let errors block future runs), but not for a
 * manual run; a failed one-off must come off the scheduler: left active with its moment in the past, the minute tick
 * would retry it forever. The failure notification is the retry signal. A run by hand that its owner stopped, while the
 * item's moment came: they do not want that one either.
 */
async function moveOn(task: FailedTask, manual: boolean, code: RunCode | null, store: FailStore): Promise<void> {
    if (manual) {
        if (code === 'stopped') await store.passMoment?.(task.id);
    } else if (isRepeating(task)) {
        await store.advanceSchedule(task.id, task.nextRunAt, task.repeatInterval, task.daysOfWeek);
    } else {
        await endOneOff(store, task);
    }
}

/** Tell the owner about the failure, in their language and in words. A notice that cannot be sent fails nothing. */
async function tellOwner(task: FailedTask, err: Error, closing: Closing | undefined): Promise<void> {
    try {
        const words = await failureNotice(task, err, closing);
        await (nodeRequire('../../stores/notificationStore') as { createNotification: (n: Record<string, unknown>) => Promise<unknown> }).createNotification({
            userId: task.userId,
            taskId: task.id,
            category: 'urgent',
            ...words,
            // A failure is the one case where the schedule itself is what you need to reach: it links back.
            link: (nodeRequire('../../utils/appPaths') as { coworkTaskPath: (id: string) => string }).coworkTaskPath(task.id),
        });
    } catch (e) {
        bestEffort('core/cowork/failRun', e);
    }
}

/** `close`: the run's own row, and what it did before it failed. */
export async function failRun(task: FailedTask, err: Error, { manual = false, store, close }: { manual?: boolean; store: FailStore; close?: Closing }): Promise<void> {
    // It is no longer its item's run (./runLease.mts): it says nothing about the item any more.
    if (err instanceof RunTakenOverError) {
        log.info(`[AITaskRunner] The run of ${task.id} was closed meanwhile; it ends here`);
        return;
    }
    const code = runCodeOf(err) ?? (isAiUnavailable(err) ? 'ai_unavailable' : null);
    // Before the error is marked: once the item stops saying 'running', a tick must not find this moment still due.
    await moveOn(task, manual, code, store);
    const closing = code && !close?.outcome ? { ...close, outcome: { kind: code } } : close;
    if (await store.markError(task.id, err, closing) === false) return;
    // Ended by its owner's own choice: nothing went wrong, so nobody is alarmed.
    if (code && NEUTRAL_ENDS.has(code)) return;
    await tellOwner(task, err, closing);
}
