import { createRequire } from 'node:module';
import { codeAccessChanges, codeWirings, type CodeAccessChange, type CodeWiring } from '../../../appStudio/codeReachPolicy.mts';
import { isObj } from './heldCard.mts';

type Obj = Record<string, unknown>;
const nodeRequire = createRequire(import.meta.url);
const { findNode } = nodeRequire('../../../appStudio/definitionOps') as { findNode: (def: Obj, id: string) => { node: Obj } | null };
const WIRING_CALLS = new Set(['app_bind_action', 'app_update_component', 'app_add_components', 'app_code_screen']);

function eventOf(def: Obj, w: CodeWiring): Obj | null {
    if (!isObj(def.codeComponents) || !Object.hasOwn(def.codeComponents, w.component)) return null;
    const c = def.codeComponents[w.component];
    const events = isObj(c) ? c.events : null;
    if (!isObj(events) || !Object.hasOwn(events, w.event)) return null;
    const event = events[w.event];
    return isObj(event) ? event : null;
}

function knownAction(def: Obj, w: CodeWiring): Obj | null {
    if (!isObj(def.actions) || !Object.hasOwn(def.actions, w.actionId)) return null;
    const action = def.actions[w.actionId];
    return isObj(action) ? action : null;
}

/** Give the builder a repair instruction before asking the user to confirm an invalid return contract. */
export function resultProblem(name: string, before: unknown, after: unknown): string | null {
    if (!WIRING_CALLS.has(name) || !isObj(after) || !isObj(after.codeComponents)) return null;
    const was = new Map(codeWirings(before).map(w => [w.key, w.actionId]));
    for (const w of codeWirings(after)) {
        if (w.actionId === was.get(w.key) || eventOf(after, w)?.returns !== true) continue;
        const action = knownAction(after, w);
        if (!action || isObj(action.resultShape)) continue;
        return `Event "${w.event}" returns data to ${w.component}, but ${w.actionId} has no resultShape. No wiring changed. Bind independent local events first. Update the action with app_set_action as a sequence with an explicit resultShape, then bind this event alone. For AI text use resultShape:{type:"string"}, an ai_generate step with resultVar:"answer" and a return step with value:{kind:"formula",expr:"vars.answer.text"}. Show the returned value only on ok.`;
    }
    return null;
}

/**
 * A single new outbound event alongside independent internal events on the same instance.
 * Preserve the internal events now. Replay only the missing binding after confirmation.
 * Replacements, public exposure and wider changes keep the all-or-nothing confirmation path.
 */
export function separateEvents(name: string, before: unknown, after: unknown, changes: CodeAccessChange[]) {
    if (!WIRING_CALLS.has(name) || changes.length !== 1 || changes[0].kind !== 'event' || !isObj(after)) return null;
    const w = changes[0].wiring;
    const { nodeId, event, actionId } = w;
    const was = new Set(codeWirings(before).map(prev => prev.key));
    if (was.has(w.key) || !knownAction(after, w) || !eventOf(after, w)) return null;
    const local = codeWirings(after).some(other => other.nodeId === nodeId && !other.outbound.length
        && !was.has(other.key) && knownAction(after, other) && eventOf(after, other));
    if (!local) return null;
    const draft = structuredClone(after);
    const props = findNode(draft, nodeId)?.node.props;
    if (!isObj(props) || !isObj(props.events) || props.events[event] !== actionId) return null;
    delete props.events[event];
    if (codeAccessChanges(before, draft).length) return null;
    return { draft, name: 'app_bind_action', args: { nodeId, event, actionId } };
}
