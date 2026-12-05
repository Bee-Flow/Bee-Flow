/**
 * What the Steps section of a task says, worked out from its plan. The web's plan helpers `coworkPlanModel.ts` (planStatusOf,
 * canApprove, canTry, appLabel, appsByEffect) and `coworkWiringModel.ts` triedLines are generated into ../mirror;
 * ports pinned by plan.lockstep.test.ts: `task/coworkTaskModel.ts` (inRunOrder, planSteps, stepWord, planMayDo), `coworkOverviewModel.ts` plainStepTitle,
 * `task/coworkTaskSendsModel.ts` recipientWord.
 */

import type { TranslateFn } from '@/core/i18n';

import type { PlanEffect, PlanState, PlanStepKind } from './planTypes';
import { appLabel, appsByEffect } from '../mirror/coworkPlanModel';

export type { PlanStatus } from '../mirror/coworkPlanModel';
export { appLabel, appsByEffect, canApprove, canTry, planStatusOf } from '../mirror/coworkPlanModel';
export { triedLines, type TriedLines } from '../mirror/coworkWiringModel';

export function inRunOrder<S extends { id: string }>(steps: readonly S[], runOrder: readonly string[] | undefined): S[] {
    if (!runOrder || runOrder.length === 0) return [...steps];
    const at = new Map(runOrder.map((id, i) => [id, i]));
    const last = runOrder.length;
    return steps
        .map((s, i) => ({ s, i }))
        .sort((a, b) => (at.get(a.s.id) ?? last + a.i) - (at.get(b.s.id) ?? last + b.i))
        .map(({ s }) => s);
}

const KIND_FALLBACK: Record<PlanStepKind, string> = { fixed: 'A fixed step', ai: 'An AI step', ask: 'A question for you', deliver: 'A result for you' };

/** A step's title as a person reads it: its own title, words instead of a tool name, never a bare id. */
export function plainStepTitle(step: { id: string; title: string; kind: PlanStepKind; type?: string; scriptNumber?: number }, t: TranslateFn): string {
    const title = String(step.title ?? '').trim();
    if (step.type === 'code' && (!title || title === step.id || title.toLowerCase() === 'code')) {
        return t('cowork_task.steps.script_number', 'Script {number}', { number: step.scriptNumber ?? '' }).trim();
    }
    if (!title || title === step.id || /^[a-z]{1,3}_[0-9a-f]{4,}$/i.test(title)) {
        return t(`cowork_overview.step.${step.kind}`, KIND_FALLBACK[step.kind] ?? KIND_FALLBACK.fixed);
    }
    if (/^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(title)) {
        const words = title.replaceAll('_', ' ');
        return words.charAt(0).toUpperCase() + words.slice(1);
    }
    return title;
}

type StepSort = 'read' | 'change' | 'send' | 'ai' | 'ask';

export interface TaskStep {
    id: string;
    title: string;
    sort: StepSort;
    app: string | null;
    helper: boolean;
    depth: number;
    /** Changed or new since the steps were last approved. */
    changed: boolean;
    to: string | null;
}

const SORT_OF_EFFECT: Record<PlanEffect, StepSort> = { reads: 'read', writes: 'change', sends: 'send' };

function sortOf(step: { kind: PlanStepKind; effect: PlanEffect }): StepSort {
    if (step.kind === 'ai') return 'ai';
    if (step.kind === 'ask') return 'ask';
    if (step.kind === 'deliver') return 'send';
    return SORT_OF_EFFECT[step.effect] ?? 'read';
}

/** The plan's steps in run order, with the Changed mark while they differ from the approved ones. */
export function planSteps(state: PlanState, t: TranslateFn): TaskStep[] {
    const draft = state.draft;
    if (!draft) return [];
    const changed = new Set(state.approved && !state.upToDate ? state.stepChanges.filter((c) => c.change !== 'removed').map((c) => c.id) : []);
    return inRunOrder(draft.steps, draft.runOrder).map((step) => ({
        id: step.id,
        title: plainStepTitle(step, t),
        sort: sortOf(step),
        app: step.app ? appLabel(step.app) : null,
        helper: step.helper && step.type !== 'code',
        depth: step.depth,
        changed: changed.has(step.id),
        to: draft.recipients[step.id] ?? null,
    }));
}

export function recipientWord(recipient: string | null | undefined, t: TranslateFn): string | null {
    if (!recipient) return null;
    if (recipient === 'owner') return t('cowork_task.sends.you_lower', 'you');
    if (recipient === '*') return t('cowork_task.send.anyone', 'the addresses it picks');
    return recipient.split(',').join(', ');
}

/** The word under a step's title. */
export function stepWord(step: Pick<TaskStep, 'sort' | 'helper' | 'to'>, t: TranslateFn): string {
    if (step.helper) return t('cowork_task.steps.word.prepares', 'Prepares the data');
    switch (step.sort) {
        case 'ai':
            return t('cowork_task.steps.word.ai', 'AI writes or decides');
        case 'ask':
            return t('cowork_task.steps.word.ask', 'Asks you');
        case 'send': {
            const who = recipientWord(step.to, t);
            return who ? t('cowork_task.steps.word.send_to', 'Sends to {who}', { who }) : t('cowork_task.steps.word.send', 'Sends');
        }
        case 'change':
            return t('cowork_task.steps.word.change', 'Changes');
        default:
            return t('cowork_task.steps.word.read', 'Reads');
    }
}

export interface MayDo {
    read: string[];
    change: string[];
    send: string[];
}

/** What fixed steps may read, change and send: the approved steps' permissions, else the draft's. */
export function planMayDo(state: PlanState, t: TranslateFn): MayDo {
    const permissions = state.approved?.permissions ?? state.draft?.permissions;
    const apps = appsByEffect(permissions);
    const send = [...apps.sends];
    if (permissions?.sends === 'owner') send.push(t('cowork_task.may.to_you', 'A message to you'));
    if (permissions?.sends === 'others') send.push(t('cowork_task.may.to_others', 'Messages to other people'));
    return { read: apps.reads, change: apps.writes, send };
}
