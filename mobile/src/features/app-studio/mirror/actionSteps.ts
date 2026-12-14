// GENERATED from agent-hub/src/components/admin/Studio/AppStudio/state/actionSteps.ts by scripts/gen-shared-mirror.mjs — do not edit
import { childStepSlots } from './definition/stepFlow.mjs';
import type { AppAction } from '../core/types';

const MAX_NESTING = 9; // MAX_ACTION_DEPTH + 1 in the server's actionCalls visitor.
export type ActionSite = { step: AppAction; path: string };

export function isObject(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function ownAction(actions: unknown, id: string | null | undefined): AppAction | null {
    if (!isObject(actions) || !id || !Object.hasOwn(actions, id)) return null;
    const action = actions[id];
    return isObject(action) && typeof action.kind === 'string' ? action as AppAction : null;
}

/** All possible steps, including alternatives and error handlers. This is not an execution trace. */
export function actionSites(action: unknown): ActionSite[] {
    const sites: ActionSite[] = [];
    function walk(list: unknown[], base: string, depth: number) {
        list.forEach((step, index) => {
            if (!isObject(step)) return;
            const path = `${base}[${index}]`;
            if (typeof step.kind === 'string') sites.push({ step: step as AppAction, path });
            if (depth >= MAX_NESTING) return;
            for (const slot of childStepSlots(step)) walk(slot.steps, path + slot.suffix, depth + 1);
        });
    }
    if (!isObject(action)) return sites;
    if (action.kind !== 'sequence') walk([action], 'action', 1);
    else if (Array.isArray(action.steps)) walk(action.steps, 'steps', 1);
    return sites;
}

export function calleesOf(action: unknown): string[] {
    return actionSites(action).flatMap(({ step }) =>
        step.kind === 'call_action' && typeof step.actionId === 'string' && step.actionId ? [step.actionId] : []);
}
