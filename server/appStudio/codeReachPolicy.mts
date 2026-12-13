/**
 * What app code can reach through the actions its events run: the rule that an event from a code
 * component never sends data out of Bee Flow unnoticed. Pure, no I/O: the validator, the access
 * contract of the check before publication and the builder's held changes all read this module.
 *
 *   outboundStepsOf(def, actionId)   the outbound step kinds an action runs, its calls included
 *                                    (the `egress` answer of every step kind, componentSpecs/stepMeta.js)
 *   codeWirings(def)                 every event a placed code component wires: where, to which
 *                                    action, and which outbound steps that action reaches
 *   publicComponents(def)            the components declared public
 *   codeWidening(before, after)      what a change of the definition newly allows code to reach:
 *                                    a component made public, an event that newly reaches an
 *                                    outbound step. One sentence each; empty when nothing widened.
 *   mayTouchCode(name, args, def)    whether a builder call may change any of that (worth comparing)
 *   guardCodeWidening(name, args, wrap)  over MCP: undo and refuse a call that widens it
 *
 * The rule (read by validate/codeComponentChecks.mts and code/goLiveInputs.mts):
 *   - on a public page an event may not reach an outbound step at all (a validation error);
 *   - elsewhere it may, after a person confirms it: the builder holds the call that wires it, and
 *     the check before publication asks an acknowledgement for it.
 * A step kind without an egress answer counts as outbound (stepRegistry.stepPolicy).
 */

import { createRequire } from 'node:module';
import { childStepSlots } from '../shared/appDefinition/stepFlow.mjs';
import { closeOverCalls, ownAction } from './actionCalls.mts';

const nodeRequire = createRequire(import.meta.url);
const { stepPolicy } = nodeRequire('./componentSpecs/stepRegistry.js') as { stepPolicy: (kind: unknown, form: 'egress') => string };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export type CodeWiring = {
    /** `<component>.<event>@<nodeId>`: one wiring of one placed instance. */
    key: string;
    screenId: string; nodeId: string; component: string; event: string; actionId: string;
    /** The outbound step kinds the action reaches, sorted; empty when it stays inside Bee Flow. */
    outbound: string[];
};

const MAX_DEPTH = 12;

/** Every step of one action (a sequence's steps or the bare action), child steps included. */
function stepsOf(action: unknown, visit: (step: Obj) => void): void {
    const go = (list: unknown[], depth: number): void => {
        for (const step of list) {
            if (!isObject(step)) continue;
            visit(step);
            if (depth >= MAX_DEPTH) continue;
            for (const slot of childStepSlots(step) as Array<{ steps: unknown[] }>) go(listOf(slot.steps), depth + 1);
        }
    };
    if (!isObject(action)) return;
    go(action.kind === 'sequence' ? listOf(action.steps) : [action], 1);
}

/** The outbound step kinds `actionId` runs, through its calls too. */
export function outboundStepsOf(def: unknown, actionId: string): string[] {
    const actions = isObject(def) && isObject(def.actions) ? def.actions : {};
    const out = new Set<string>();
    for (const id of closeOverCalls(actions, [actionId])) {
        stepsOf(ownAction(actions, id), (step) => {
            if (step.kind === 'call_action') return; // its callee is walked in its own right
            if (stepPolicy(step.kind, 'egress') === 'outbound') out.add(String(step.kind));
        });
    }
    return [...out].sort();
}

/** Every code_component node of every screen (containers, tabs and modals included), with its screen. */
export function placedComponents(def: unknown): Array<{ screenId: string; node: Obj; props: Obj }> {
    const out: Array<{ screenId: string; node: Obj; props: Obj }> = [];
    const seen = new Set<unknown>();
    for (const screen of listOf(isObject(def) ? def.screens : undefined)) {
        if (!isObject(screen)) continue;
        const screenId = typeof screen.id === 'string' ? screen.id : '';
        const visit = (v: unknown, depth: number): void => {
            if (depth > 40 || v === null || typeof v !== 'object' || seen.has(v)) return;
            seen.add(v);
            if (Array.isArray(v)) { for (const x of v) visit(x, depth + 1); return; }
            const obj = v as Obj;
            if (obj.type === 'code_component') out.push({ screenId, node: obj, props: isObject(obj.props) ? obj.props : {} });
            for (const child of Object.values(obj)) visit(child, depth + 1);
        };
        visit(screen.sections, 0);
    }
    return out;
}

/** Every event a placed code component wires, sorted by key. */
export function codeWirings(def: unknown): CodeWiring[] {
    const out: CodeWiring[] = [];
    for (const { screenId, node, props } of placedComponents(def)) {
        if (props.enabled === false || !isObject(props.events)) continue;
        const component = typeof props.component === 'string' ? props.component : '';
        const nodeId = typeof node.id === 'string' ? node.id : '';
        for (const [event, actionId] of Object.entries(props.events)) {
            if (typeof actionId !== 'string' || !actionId) continue;
            out.push({ key: `${component}.${event}@${nodeId}`, screenId, nodeId, component, event, actionId, outbound: outboundStepsOf(def, actionId) });
        }
    }
    return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The names of the components the definition declares public. */
export function publicComponents(def: unknown): string[] {
    const decls = isObject(def) && isObject(def.codeComponents) ? def.codeComponents : {};
    return Object.keys(decls).filter((name) => isObject(decls[name]) && (decls[name] as Obj).public === true).sort();
}

/** Whether a definition holds anything this module judges: declared or placed code components. */
export function hasCode(def: unknown): boolean {
    return isObject(def) && (isObject(def.codeComponents) || placedComponents(def).length > 0);
}

/** Whether a builder call may change what app code reaches: the draft has code, or the call places or declares some. */
export function mayTouchCode(name: string, args: unknown, def: unknown): boolean {
    if (hasCode(def) || name.startsWith('app_code')) return true;
    try { return JSON.stringify(args ?? null).includes('code_component'); } catch { return true; }
}

/**
 * Over MCP there is no card to confirm a widening on (the product holds such a call for a person:
 * usecases/ai/appStudioBuilder/heldCode.mts). Call before a builder call; the returned check, given
 * the call's result, undoes the call and answers the refusal when app code now reaches more, else null.
 */
export function guardCodeWidening(name: string, args: unknown, wrap: { def: unknown }): (result: unknown) => { error: string; _fixHint: string } | null {
    if (!mayTouchCode(name, args, wrap.def)) return () => null;
    const before = structuredClone(wrap.def);
    return (result) => {
        if (!isObject(result) || result.error) return null;
        const widened = codeWidening(before, wrap.def);
        if (!widened.length) return null;
        wrap.def = before;
        return {
            error: `Not applied: after ${name} app code would reach more. ${widened.join(' ')} A person confirms this in the App Studio editor; it cannot be confirmed over MCP.`,
            _fixHint: 'Leave this part to a person in the editor, or make the change without it (keep the component not public, or wire the event to an action that stays inside Bee Flow).',
        };
    };
}

export type CodeAccessChange =
    | { kind: 'public'; component: string }
    | { kind: 'event'; wiring: CodeWiring; fresh: string[] };

/** Keep the reach decision shared by the editor's consent card, publication and non-interactive callers. */
export function codeAccessChanges(before: unknown, after: unknown): CodeAccessChange[] {
    const out: CodeAccessChange[] = [];
    const wasPublic = new Set(publicComponents(before));
    for (const component of publicComponents(after)) {
        if (!wasPublic.has(component)) out.push({ kind: 'public', component });
    }
    const was = new Map(codeWirings(before).map((w) => [w.key, w]));
    for (const w of codeWirings(after)) {
        if (!w.outbound.length) continue;
        const old = was.get(w.key);
        const fresh = !old || old.actionId !== w.actionId ? w.outbound : w.outbound.filter((k) => !old.outbound.includes(k));
        if (fresh.length) out.push({ kind: 'event', wiring: w, fresh });
    }
    return out;
}

export function codeAccessLine(change: CodeAccessChange): string {
    if (change.kind === 'public') return `Make the code component "${change.component}" public: anonymous visitors of a public page then see it (with its props only).`;
    const w = change.wiring;
    return `Let the event "${w.event}" of the code component "${w.component}" run the action "${w.actionId}", which sends data out of Bee Flow (${change.fresh.join(', ')}).`;
}

/** What `after` newly allows code to reach compared to `before`, one sentence each. */
export function codeWidening(before: unknown, after: unknown): string[] {
    return codeAccessChanges(before, after).map(codeAccessLine);
}
