/**
 * One opportunity to repair a custom screen before the builder closes the turn.
 * Review new instances and new event declarations. Existing optional events can stay unbound.
 * The normal call gates still decide which changes the builder can make.
 */
import { placedComponents } from '../../../appStudio/codeReachPolicy.mts';
import { frameAppData } from '../../../appStudio/builderPrompt/appDataFrame.mts';
import { isObj } from './heldCard.mts';
import type { TurnTestRun } from './testReport.mts';

type Placement = ReturnType<typeof placedComponents>[number];
export type ComponentReview = { before: Set<string>; events: Map<string, Set<string>>; used: boolean };

function identity({ node, props }: Placement): string {
    return JSON.stringify([node.id, props.component]);
}

export function startComponentReview(def: unknown): ComponentReview {
    return { before: new Set(placedComponents(def).map(identity)), events: eventNames(def), used: false };
}

function eventNames(def: unknown) {
    const declarations = isObj(def) && isObj(def.codeComponents) ? def.codeComponents : {};
    const events = new Map<string, Set<string>>();
    for (const [component, decl] of Object.entries(declarations)) {
        if (isObj(decl) && isObj(decl.events)) events.set(component, new Set(Object.keys(decl.events)));
    }
    return events;
}

function missingLinks(review: ComponentReview, def: unknown) {
    const decls = eventNames(def);
    const missing: Array<{ nodeId: string; component: string; event: string }> = [];
    for (const placed of placedComponents(def)) {
        const { node, props } = placed;
        if (props.enabled === false || typeof node.id !== 'string') continue;
        const component = props.component;
        if (typeof component !== 'string') continue;
        const events = decls.get(component);
        if (!events) continue;
        const links = isObj(props.events) ? props.events : {};
        const previous = review.before.has(identity(placed)) ? review.events.get(component) : undefined;
        for (const event of events) {
            if (previous?.has(event)) continue;
            if (Object.hasOwn(links, event) && links[event]) continue;
            missing.push({ nodeId: node.id, component, event });
            if (missing.length === 8) return missing;
        }
    }
    return missing;
}

/** Call only when another iteration fits. Never after a question, a consent card or a failed save. */
export function componentReviewNote(review: ComponentReview | undefined, def: unknown, run?: TurnTestRun | null): string | null {
    if (!review || review.used) return null;
    const missing = missingLinks(review, def);
    const failed = run?.scope === 'component' && run.verdict === 'failed';
    if (!missing.length && !failed) return null;
    review.used = true;
    const lines = ['[Studio verification] Check the requested behavior before finishing.'];
    if (missing.length) {
        lines.push('These new component events have no action. Their controls cannot run an action yet.',
            frameAppData('app_code_screen', JSON.stringify(missing).slice(0, 1800)),
            'For events required by the user, use app_bind_action {nodeId,event,actionId}. Wire local actions first. Leave optional events alone. Respect all approval requirements, never broaden access.');
    }
    if (failed) lines.push('A component test failed. Check the interaction first. Repair incorrect behaviour with app_code_edit and rerun with app_run_tests. Keep all existing tests and expectations.');
    lines.push('Make the repairs now. Explain any unresolved behavior or required confirmation in the user’s language.');
    return lines.join('\n');
}
