/**
 * Who may run the owner's own things through an app: one rule for a builder's save and for a
 * builder's run (./ownerOnlyChanges.mts holds the rest of what waits for the owner).
 *
 * An OWNER STEP acts with the owner's credentials: it uses a connection or runs an automation
 * (connectorId, automationId), sends mail, or runs code. An action HOLDS one when it, or an action
 * it calls, has such a step. For every stored action that holds one, a builder's save is compared
 * by who may run that action before and after, per role and for a person without an app role
 * (runGateRules.actionRoleAccess: every wiring, screen triggers, watchers and callers). When anyone
 * gains it, whatever the ids, screens or keys of the wiring, the part waits for the owner. A change
 * of an action that holds an owner step (moving the step, changing a step that feeds it, a new
 * call) changes what the owner's credential does: it waits too. A builder's own new actions stay
 * free to wire, as they cannot hold an owner step without the owner (the step itself waits).
 *
 * Pure apart from the shared rules it reads.
 */

import { createRequire } from 'node:module';
import { ACTION_PREFIX, applyPartEdits, partHash } from './definitionParts.mts';
import { closeOverCalls } from './actionCalls.mts';
import { isObject, walkSteps } from './goLive/defWalk.mts';
import { say } from './goLive/say.mts';
import type { Said } from './goLive/say.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Gate = { actionRoleAccess: (def: unknown, id: string, role: string | null) => { allowed: boolean } };
const gate = (): Gate => nodeRequire('./runGateRules.js') as Gate;

const isObj = isObject;
const actionsOf = (def: unknown): Obj => (isObj(def) && isObj(def.actions) ? def.actions : {});

/** A step that acts with the owner's credentials. */
export function isOwnerStep(step: unknown): boolean {
    if (!isObj(step)) return false;
    if (typeof step.connectorId === 'string' && step.connectorId) return true;
    if (typeof step.automationId === 'string' && step.automationId) return true;
    return step.kind === 'send_email' || step.kind === 'send_view' || step.kind === 'code' || step.kind === 'run_automation';
}

/** Whether the action `id` of `def`, or an action it calls, has an owner step. */
export function holdsOwnerStep(def: unknown, id: string): boolean {
    const actions = actionsOf(def);
    for (const callee of closeOverCalls(actions, [id])) {
        const action = Object.hasOwn(actions, callee) ? actions[callee] : null;
        if (isOwnerStep(action)) return true;
        let found = false;
        walkSteps(action, (step) => { if (isOwnerStep(step)) found = true; });
        if (found) return true;
    }
    return false;
}

/** Every role a definition names (its roles and every role limit), and null: a person without an app role. */
function rolesOf(...defs: unknown[]): Array<string | null> {
    const out = new Set<string>();
    const visit = (v: unknown): void => {
        if (Array.isArray(v)) { for (const x of v) visit(x); return; }
        if (!isObj(v)) return;
        if (Array.isArray(v.visibleToRoles)) for (const r of v.visibleToRoles) if (typeof r === 'string') out.add(r);
        for (const x of Object.values(v)) visit(x);
    };
    for (const def of defs) {
        visit(def);
        const declared = (isObj(def) && Array.isArray(def.roles) ? def.roles : []).filter(isObj);
        for (const k of declared.flatMap((r) => [r.id, r.key])) if (typeof k === 'string') out.add(k);
    }
    return [...out, null];
}

const NO_ROLE = '\u0000';

/** For each action of `ids`: who may run it in `def` (role keys, NO_ROLE for a person without one). */
function runnersOf(def: unknown, ids: string[], roles: Array<string | null>): Map<string, Set<string>> {
    const g = gate();
    return new Map(ids.map((id) => [id, new Set(roles.filter((r) => g.actionRoleAccess(def, id, r).allowed).map((r) => r ?? NO_ROLE))]));
}

/** The stored actions that hold an owner step and that more people may run in `after` than in `before`. */
export function widenedOwnerActions(before: unknown, after: unknown): string[] {
    const held = Object.keys(actionsOf(before)).filter((id) => holdsOwnerStep(before, id));
    if (!held.length) return [];
    const roles = rolesOf(before, after);
    const was = runnersOf(before, held, roles);
    const now = runnersOf(after, held.filter((id) => Object.hasOwn(actionsOf(after), id)), roles);
    return [...now].filter(([id, runners]) => [...runners].some((r) => !was.get(id)?.has(r))).map(([id]) => id);
}

/**
 * What a person calls an action: the label of a part that runs it (actions keep no name of their
 * own once stored), else nothing (the sentence then says "an action").
 */
function nameOf(def: unknown, id: string): string {
    const { nodeActionRefs } = nodeRequire('./nodeActionRefs.mts') as typeof import('./nodeActionRefs.mts');
    let found = '';
    const visit = (v: unknown): void => {
        if (found || !v || typeof v !== 'object') return;
        if (Array.isArray(v)) { for (const x of v) visit(x); return; }
        const node = v as Obj;
        const props = isObj(node.props) ? node.props : {};
        if (typeof node.type === 'string' && nodeActionRefs(node).some((r) => r.actionId === id)) {
            const label = [props.label, props.text, props.title].find((x) => typeof x === 'string' && x.trim());
            if (typeof label === 'string') { found = label.replace(/\s+/g, ' ').trim().slice(0, 80); return; }
        }
        for (const x of Object.values(node)) visit(x);
    };
    visit(isObj(def) ? def.screens : null);
    return found;
}

/** The reason by key, naming the action when a part that runs it has a label. */
const reasonFor = (key: string, defs: unknown[], id: string): Said => {
    const name = defs.map((d) => nameOf(d, id)).find((n) => n) ?? '';
    return name ? say(`studio_builders.${key}`, { name }) : say(`studio_builders.${key}_unnamed`);
};

type Save = { part: string; content: unknown };

/** Why one part of a builder's save waits under this rule, and the owner actions it widens. */
function partReasons(stored: unknown, save: Save): { reasons: Said[]; widened: string[] } {
    const after = applyPartEdits(stored, [save]);
    const widened = widenedOwnerActions(stored, after);
    const reasons: Said[] = widened.map((id) => reasonFor('reason_owner_reach', [stored, after], id));
    if (save.part.startsWith(ACTION_PREFIX)) {
        const id = save.part.slice(ACTION_PREFIX.length);
        const was = actionsOf(stored)[id];
        const changed = was !== undefined && partHash(was) !== partHash(save.content);
        if (changed && (holdsOwnerStep(stored, id) || holdsOwnerStep(after, id))) reasons.push(reasonFor('reason_owner_action', [stored, after], id));
    }
    return { reasons, widened };
}

/**
 * Per part of a builder's save, why it waits under this rule. Each part is judged on the stored
 * definition with that part applied; what only the parts together widen (a new action that calls
 * an owner action, and the new button that runs it) makes every other part of the save wait too.
 */
export function ownerReachReasons(stored: unknown, saves: Save[]): Map<string, Said[]> {
    const out = new Map<string, Said[]>();
    const explained = new Set<string>();
    for (const s of saves) {
        const { reasons, widened } = partReasons(stored, s);
        for (const id of widened) explained.add(id);
        if (reasons.length) out.set(s.part, reasons);
    }
    if (saves.length < 2) return out;
    const together = widenedOwnerActions(stored, applyPartEdits(stored, saves)).filter((id) => !explained.has(id));
    if (!together.length) return out;
    const all = applyPartEdits(stored, saves);
    const reasons = together.map((id) => reasonFor('reason_owner_reach', [stored, all], id));
    for (const s of saves) out.set(s.part, [...(out.get(s.part) ?? []), ...reasons]);
    return out;
}
