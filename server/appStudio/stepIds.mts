/**
 * Stable step ids: a step of a sequence action carries `sid`, a short id that stays with the step
 * when steps are inserted, removed or moved around it. The runtime keeps using ordinals and walker
 * paths (sequenceWalk.mts); a sid is for what has to name the SAME step across versions: the step
 * diff (stepDiff.mts) and the step paths of saved tests (stepRefs.mts).
 *
 *   STEP_ID_SINCE   the schema version that reads `sid` (a definition with one needs it)
 *   isStepId        `s_` and 4-22 lowercase letters or digits
 *   seedStepIds     give every step of one action a sid (a writer that names steps calls it)
 *   assignStepIds   canonicalize's pass: an action that has sids keeps them complete and unique
 *   hasStepIds      whether any step carries one (schemaSince.mts)
 *   stepIndex       sid, walker path and kind of every step of one action, in pre-order
 *
 * Per action, so a definition that never had a sid keeps its bytes and its schema version: an
 * action takes sids when a writer seeds it, and from then on canonicalize fills in the sid of
 * every step added to it. A sid is unique within its action; a copied step keeps its sid only
 * where it was first. A missing sid is derived from the action id, the step's path and its kind,
 * so a client that saves the same new step at the same place twice gets the same sid both times.
 */

import { createHash } from 'node:crypto';
import { childStepSlots } from '../shared/appDefinition/stepFlow.mjs';

export const STEP_ID_SINCE = 4;
export const STEP_ID_KEY = 'sid';

type Obj = Record<string, unknown>;
export type IndexedStep = { sid: string | null; path: string; kind: string; step: Obj };

const MAX_DEPTH = 32;
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export function isStepId(v: unknown): v is string {
    if (typeof v !== 'string' || v.length < 6 || v.length > 24 || !v.startsWith('s_')) return false;
    for (const ch of v.slice(2)) if (!ID_CHARS.includes(ch)) return false;
    return true;
}

function walk(list: unknown, base: string, depth: number, out: IndexedStep[]): void {
    if (!Array.isArray(list) || depth > MAX_DEPTH) return;
    list.forEach((step, i) => {
        if (!isObject(step)) return;
        const path = `${base}[${i}]`;
        out.push({ sid: isStepId(step[STEP_ID_KEY]) ? step[STEP_ID_KEY] as string : null, path, kind: typeof step.kind === 'string' ? step.kind : '', step });
        for (const slot of childStepSlots(step)) walk(slot.steps, `${path}${slot.suffix}`, depth + 1, out);
    });
}

/** Every step of a sequence action with its sid (null when it has none), walker path and kind. */
export function stepIndex(action: unknown): IndexedStep[] {
    const out: IndexedStep[] = [];
    if (isObject(action) && action.kind === 'sequence') walk(action.steps, 'steps', 0, out);
    return out;
}

function derive(actionId: string, at: IndexedStep, taken: Set<string>): string {
    let seed = `${actionId}|${at.path}|${at.kind}`;
    for (;;) {
        const sid = `s_${createHash('sha256').update(seed).digest('hex').slice(0, 10)}`;
        if (!taken.has(sid)) return sid;
        seed += '+';
    }
}

/** Give every step of `action` a unique sid, in place; a valid one is kept where it first occurs. Returns how many were written. */
export function seedStepIds(action: unknown, actionId: string): number {
    const steps = stepIndex(action);
    const taken = new Set<string>();
    const missing: IndexedStep[] = [];
    for (const at of steps) {
        if (at.sid && !taken.has(at.sid)) taken.add(at.sid);
        else missing.push(at);
    }
    for (const at of missing) {
        const sid = derive(actionId, at, taken);
        taken.add(sid);
        at.step[STEP_ID_KEY] = sid;
    }
    return missing.length;
}

function sequences(def: unknown): Array<[string, unknown]> {
    const actions = isObject(def) && isObject(def.actions) ? def.actions : {};
    return Object.entries(actions).filter(([, a]) => isObject(a) && a.kind === 'sequence');
}

/**
 * Canonicalize's pass, in place: an action whose steps carry a sid gets one on every step (new,
 * copied or malformed ones replaced); an action without any is left as it is, and so is a stray
 * key that is not a sid there (dropped). Returns how many were written.
 */
export function assignStepIds(def: unknown): number {
    let written = 0;
    for (const [id, action] of sequences(def)) {
        const steps = stepIndex(action);
        if (steps.some((at) => at.sid !== null)) written += seedStepIds(action, id);
        else for (const at of steps) delete at.step[STEP_ID_KEY];
    }
    return written;
}

/** True when a step of a sequence action carries a sid (the definition needs STEP_ID_SINCE). */
export function hasStepIds(def: unknown): boolean {
    return sequences(def).some(([, action]) => stepIndex(action).some((at) => at.sid !== null));
}
