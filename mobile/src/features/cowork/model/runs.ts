/**
 * One run of a task in its owner's words: its status in the task vocabulary, one plain line for its row (the server's
 * own sentence `plain` where it has one), why it went that way, and its result as Markdown. The web's own code
 * (../mirror/coworkRunModel.ts, generated); runs.lockstep.test.ts runs both on the same runs. The phone's run may
 * arrive without a status: it is read as an empty one.
 */

import type { TranslateFn } from '@/core/i18n';


import type { TaskStatus } from './taskStatus';
import type { CoworkRun } from './types';
import type { CoworkRun as WebRun } from './webTypes';
import * as web from '../mirror/coworkRunModel';

const read = (run: CoworkRun): WebRun => ({ ...run, status: run.status ?? '' });

export const { keepLineBreaks } = web;

export const runFailed = (run: Pick<CoworkRun, 'status'>): boolean => web.runFailed({ status: run.status ?? '' });

/** What came out of a run, as Markdown; '' for a run that failed, waits or was stopped before it wrote anything. */
export const runMarkdown = (run: CoworkRun): string => web.runMarkdown(read(run));

/** A run in the task vocabulary: Running, Needs you, Failed, Stopped, Nothing to do or Done. */
export const runStatus = (run: Pick<CoworkRun, 'status' | 'review' | 'producedOutput' | 'outcome'>): TaskStatus =>
    web.runStatus({ ...run, status: run.status ?? '' });

/** One plain line for a run: the server's own sentence when it has one, else what came out of it, or that it stopped. */
export const runLine = (run: CoworkRun, t: TranslateFn, markdown = runMarkdown(run)): string => web.runLine(read(run), t, markdown);

/** Why a run went the way it did, for its opened row. The raw error is never this. */
export const runReason = (run: CoworkRun, t: TranslateFn): string => web.runReason(read(run), t);
