/**
 * What changes between two versions of a plan, step by step, as its owner reads it: a step that is new, one that is
 * gone, and one whose work changed. Layout is not a change (./planPermissions.mts leaves it out of the fingerprint
 * too), and a loop is not changed because a step inside it changed: that step is listed itself.
 *
 * Also the one question the cheaper-with-age offer asks of a proposed plan (core/cowork/cheaper/stableSteps.mts): did
 * exactly one step change, and is it now a fixed step?
 */

import { createRequire } from 'node:module';
import type { Definition, DefStep, StepKind, ToolLookups } from './planTypes.mts';
import { kindOfStepType } from './coworkStepList.mts';
import { LAYOUT_EDGE_KEYS, LAYOUT_NODE_KEYS } from './planPermissions.mts';
import { planViewOf } from './planView.mts';
import { stepsOf } from './planWalk.mts';

const nodeRequire = createRequire(import.meta.url);
const { stableStringify } = nodeRequire('../../../utils/stableJson.js') as {
    stableStringify: (value: unknown, opts?: { undefined?: 'null' | 'drop' | 'raw' }) => string;
};

export type Change = 'added' | 'changed' | 'removed';
/** A piece of a changed step's own text (its instruction, a message), before and after, for its owner to read. */
export interface TextChange { before: string; after: string }
export interface StepChange { id: string; title: string; kind: StepKind; change: Change; text?: TextChange[] }

/** Keys that hold no text an owner reads: ids, wiring and the tool's name. */
const NOT_TEXT: ReadonlySet<string> = new Set(['id', 'type', 'tool', 'parentId', 'credentialId', 'connectionId', 'model', 'modelTier']);
/** At most this many pieces per step, each cut to this length: enough to read a checklist, never a whole document. */
const MAX_TEXTS = 4;
const MAX_TEXT = 1500;

/** Every string in a step, by its place in the step. */
function textsOf(value: unknown, path = '', out = new Map<string, string>()): Map<string, string> {
    if (typeof value === 'string') { out.set(path, value); return out; }
    if (Array.isArray(value)) { value.forEach((v, i) => textsOf(v, `${path}[${i}]`, out)); return out; }
    if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) if (!NOT_TEXT.has(k) && !LEFT_OUT.has(k)) textsOf(v, path ? `${path}.${k}` : k, out);
    }
    return out;
}

const cut = (text: string): string => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);

/** What changed in a step's own text, piece by piece; empty when only its settings changed. */
function textChangesOf(was: DefStep, now: DefStep): TextChange[] {
    const before = textsOf(was);
    const after = textsOf(now);
    const out: TextChange[] = [];
    for (const path of new Set([...before.keys(), ...after.keys()])) {
        const b = before.get(path) ?? '';
        const a = after.get(path) ?? '';
        // Text an owner reads has a space or a line in it on one side; a bare value (an id, a choice) is a setting.
        if (a !== b && (/\s/.test(a.trim()) || /\s/.test(b.trim()))) out.push({ before: cut(b), after: cut(a) });
        if (out.length === MAX_TEXTS) break;
    }
    return out;
}

const LEFT_OUT: ReadonlySet<string> = new Set([...LAYOUT_NODE_KEYS, 'body', 'branches']);

/** A step's own work, without its layout and its children, in a fixed key order. */
function workOf(step: DefStep): string {
    const own: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(step)) if (!LEFT_OUT.has(k)) own[k] = v;
    return stableStringify(own, { undefined: 'drop' });
}

function byId(definition: Definition | null | undefined): Map<string, { work: string; parentId: string | null; step: DefStep }> {
    return new Map(stepsOf(definition).map((w) => [w.id, { work: workOf(w.step), parentId: w.parentId, step: w.step }]));
}

/** The steps that are new, gone or changed in `next` against `base`, in the order the owner reads them. */
export function changesOf(base: Definition | null | undefined, next: Definition | null | undefined, lookups: ToolLookups): StepChange[] {
    const before = byId(base);
    const after = byId(next);
    const out: StepChange[] = [];
    for (const step of planViewOf(next, lookups).steps) {
        const was = before.get(step.id);
        const now = after.get(step.id);
        if (!was) out.push({ id: step.id, title: step.title, kind: step.kind, change: 'added' });
        else if (now && (was.work !== now.work || was.parentId !== now.parentId)) {
            const text = textChangesOf(was.step, now.step);
            out.push({ id: step.id, title: step.title, kind: step.kind, change: 'changed', ...(text.length ? { text } : {}) });
        }
    }
    for (const step of planViewOf(base, lookups).steps) {
        if (!after.has(step.id)) out.push({ id: step.id, title: step.title, kind: step.kind, change: 'removed' });
    }
    return out;
}

const edgesOf = (definition: Definition | null | undefined): string => stableStringify(
    (Array.isArray(definition?.edges) ? definition.edges : []).map((e: unknown) => {
        if (!e || typeof e !== 'object') return e;
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(e)) if (!LAYOUT_EDGE_KEYS.includes(k)) out[k] = v;
        return out;
    }),
    { undefined: 'drop' },
);

/** Exactly `stepId` changed between `base` and `next` (same wiring, nothing added or gone), and it is now a fixed step. */
export function onlyStepMadeFixed(base: Definition | null | undefined, next: Definition | null | undefined, stepId: string, lookups: ToolLookups): boolean {
    const changes = changesOf(base, next, lookups);
    if (changes.length !== 1 || changes[0]?.id !== stepId || changes[0].change !== 'changed') return false;
    if (edgesOf(base) !== edgesOf(next) || stableStringify(base?.trigger ?? null) !== stableStringify(next?.trigger ?? null)) return false;
    const made = stepsOf(next).find((w) => w.id === stepId);
    return !!made && kindOfStepType(made.type) === 'fixed';
}
