/**
 * The step diff between two versions of an app: per action, which steps were added, removed,
 * changed or moved, each named by its stable step id (stepIds.mts). A step inserted before
 * another does not make the later one "changed": the sid follows the step, the path is only
 * where it is now. A step without a sid (an action that never took sids) is matched by its path.
 *
 *   diffActionSteps(before, after)       one action
 *   diffDefinitionSteps(before, after)   every action of two definitions, unchanged ones left out
 */

import { createRequire } from 'node:module';
import { childStepSlots } from '../shared/appDefinition/stepFlow.mjs';
import { stepIndex } from './stepIds.mts';
import type { IndexedStep } from './stepIds.mts';

const nodeRequire = createRequire(import.meta.url);
const { canonicalJson } = nodeRequire('../utils/stableJson') as { canonicalJson: (v: unknown) => string };

type Obj = Record<string, unknown>;
export type StepRef = { sid: string | null; kind: string; path: string };
export type StepChange = StepRef & { from?: string; fields?: string[] };
export type ActionStepDiff = { added: StepRef[]; removed: StepRef[]; changed: StepChange[]; moved: StepChange[] };
export type DefinitionStepDiff = { actions: Record<string, ActionStepDiff & { action: 'added' | 'removed' | 'changed' }> };

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const keyOf = (at: IndexedStep): string => (at.sid ? `sid:${at.sid}` : `path:${at.path}`);
const refOf = (at: IndexedStep): StepRef => ({ sid: at.sid, kind: at.kind, path: at.path });

/** The fields that make one step what it is: its child step lists are other steps, left out. */
function ownFields(step: Obj): Obj {
    const out: Obj = { ...step };
    delete out.sid;
    for (const slot of childStepSlots(step)) {
        // `.then` a list of steps; `.cases[0].steps` the steps of one case (its condition stays);
        // `.onError.steps` the steps of a handler (its `stop` stays).
        const [head, inner] = slot.suffix.slice(1).split('.');
        const bracket = head.indexOf('[');
        const field = bracket === -1 ? head : head.slice(0, bracket);
        const value = out[field];
        if (bracket !== -1 && Array.isArray(value)) {
            const k = Number(head.slice(bracket + 1, -1));
            out[field] = value.map((c, i) => (i === k && isObject(c) ? { ...c, [inner]: null } : c));
        } else if (inner && isObject(value)) out[field] = { ...value, [inner]: null };
        else out[field] = null;
    }
    return out;
}

function changedFields(a: Obj, b: Obj): string[] {
    const x = ownFields(a);
    const y = ownFields(b);
    const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].sort();
    return keys.filter((k) => canonicalJson(x[k] ?? null) !== canonicalJson(y[k] ?? null));
}

/**
 * The list a step sits in, named by its parent step's key and the list's place in that step
 * (`root`, or `sid:s_x.then`): a step pushed down by an insert stays in the same list, so it is
 * not "moved"; one taken into a branch or out of it is.
 */
function placeOf(at: IndexedStep, steps: readonly IndexedStep[]): string {
    const list = at.path.slice(0, at.path.lastIndexOf('['));
    let parent: IndexedStep | null = null;
    for (const p of steps) {
        if (list.startsWith(`${p.path}.`) && (!parent || p.path.length > parent.path.length)) parent = p;
    }
    return parent ? `${keyOf(parent)}${list.slice(parent.path.length)}` : 'root';
}

export function diffActionSteps(before: unknown, after: unknown): ActionStepDiff {
    const was = stepIndex(before);
    const now = stepIndex(after);
    const wasBy = new Map(was.map((at) => [keyOf(at), at]));
    const nowBy = new Map(now.map((at) => [keyOf(at), at]));
    const diff: ActionStepDiff = { added: [], removed: [], changed: [], moved: [] };
    for (const at of now) {
        const old = wasBy.get(keyOf(at));
        if (!old) { diff.added.push(refOf(at)); continue; }
        const fields = changedFields(old.step, at.step);
        if (fields.length) diff.changed.push({ ...refOf(at), fields });
        if (placeOf(old, was) !== placeOf(at, now)) diff.moved.push({ ...refOf(at), from: old.path });
    }
    for (const at of was) if (!nowBy.has(keyOf(at))) diff.removed.push(refOf(at));
    return diff;
}

const isEmpty = (d: ActionStepDiff): boolean => !d.added.length && !d.removed.length && !d.changed.length && !d.moved.length;
const actionsOf = (def: unknown): Obj => (isObject(def) && isObject(def.actions) ? def.actions : {});

export function diffDefinitionSteps(before: unknown, after: unknown): DefinitionStepDiff {
    const a = actionsOf(before);
    const b = actionsOf(after);
    const out: DefinitionStepDiff = { actions: {} };
    for (const id of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
        const diff = diffActionSteps(a[id], b[id]);
        const state = !Object.hasOwn(a, id) ? 'added' : !Object.hasOwn(b, id) ? 'removed' : 'changed';
        if (state !== 'changed' || !isEmpty(diff)) out.actions[id] = { action: state, ...diff };
    }
    return out;
}
