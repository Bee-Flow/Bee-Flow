/**
 * A task that starts on an event (a new mail, a call, a row, a file, another task) does its work with its steps or as
 * an agent: a sentence on its own cannot act on what an event brings (core/cowork/eventRun.mts, mailTriggerRun.mts). So
 * neither may be taken off while the other is not there: the task would wait for its event and then do nothing.
 *
 * Asked by everything that takes steps or an agent off: "let Bee work it out every run" (./coworkSetup.mts), taking the
 * plan off (./coworkPlan.mts) and an update without an agent (./coworkTrigger.js).
 */

import { requiresApproval } from '../core/cowork/taskSetup.mts';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };

interface Item { independence?: string | null; triggerKind?: string | null; agentId?: string | null; planId?: string | null; planAutomationId?: string | null; setup?: { steps?: string | null; askFirst?: boolean | null } | null }

export const startsOnEvent = (item: Item): boolean => !!item.triggerKind && item.triggerKind !== 'schedule';

/** It starts on an event and no agent does the work: its steps are all it has. */
export const needsSteps = (item: Item): boolean => startsOnEvent(item) && !item.agentId;

const refused = (message: string) => new HttpError(409, 'cowork_needs_steps', message);

/** Refuse to take the steps off a task that has nothing else to handle its event with. */
export function assertMayLoseSteps(item: Item): void {
    if (requiresApproval(item)) throw refused('This assignment needs fixed steps to ask for your approval. Keep the steps or review its approval settings first.');
    if (needsSteps(item)) throw refused('This assignment starts on an event and handles it with its steps. Without them nothing would handle it. Change when it starts first, or let an agent do it.');
}

/** Refuse to take the agent off a task that starts on an event and has no steps (or is not getting any). */
export function assertMayLoseAgent(item: Item): void {
    const steps = item.planAutomationId || item.planId || item.setup?.steps === 'wanted' || item.setup?.steps === 'failed';
    if (startsOnEvent(item) && !steps) throw refused('This assignment starts on an event and its agent handles it. Without the agent nothing would handle it. Change when it starts first, or give it steps.');
}
