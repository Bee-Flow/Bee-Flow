/**
 * The rule that the AI never loosens a saved test (./runTests.mts upsertTest). A write by the AI
 * to a test that is already saved may only add: new expectations, and mocks of steps that had
 * none. It is refused when it drops or changes an expectation (that is a proposal a person
 * confirms, app_propose_expectation), or when it changes what the test runs with: the scope, a
 * saved mock answer, an approval's answer (the kind says which, TestKind.changedParts), or the
 * confirmed sentence of what the test is for, which would clear the confirmation. Pure.
 */

import { isDeepStrictEqual } from 'node:util';
import type { Obj, TestKind } from './testTypes.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';

/**
 * Every expectation of the saved spec must still be there, unchanged. The paths of those that
 * are not, or null when the new spec keeps them all.
 */
export function loosenedBy(kind: TestKind, saved: Obj, next: Obj): string[] | null {
    const keep = [...kind.expectations(next)];
    const gone: string[] = [];
    // JSONB can reorder object keys. Preserve multiplicity and array order, independent of object order.
    for (const e of kind.expectations(saved)) {
        const index = keep.findIndex(n => n.path.trim() === e.path.trim() && n.op === e.op && isDeepStrictEqual(n.value, e.value));
        if (index < 0) gone.push(e.path);
        else keep.splice(index, 1);
    }
    return gone.length ? gone : null;
}

/** The AI's write of a saved test: the def it is checked against, and what it would store. */
export type AiWrite = { def: Obj; target: Obj; name: string; spec: Obj; intent: string | null };

/** A new, private proposal may fix just the accessible name of the one
 * control the renderer could not use. Match the rest of the spec exactly,
 * including all input values, placement, waits, expectations and step order. */
function repairedLabel(saved: Obj, next: Obj, index: number): boolean {
    const before = saved.journey;
    if (!Array.isArray(before) || !Array.isArray(next.journey)) return false;
    const step = before[index];
    const replacement = next.journey[index];
    const key = typeof step?.click === 'string' ? 'click' : 'fill';
    if (typeof step?.[key] !== 'string' || typeof replacement?.[key] !== 'string') return false;
    const journey = before.slice();
    journey[index] = { ...step, [key]: replacement[key] };
    return isDeepStrictEqual({ ...saved, journey }, next);
}

/** The refusal of an AI write that loosens the saved test `existing`, or null when it only adds. */
export function loosenRefusal(kind: TestKind, existing: TestRow, write: AiWrite, failedDraftControl?: number): Obj | null {
    // Both specs as they run now: a step pinned by its stable id compares by the step's path.
    const read = (spec: Obj): Obj => (kind.asRun ? kind.asRun(write.def, write.target, spec) : spec);
    const saved = read(existing.spec);
    const w = { ...write, spec: read(write.spec) };
    const gone = loosenedBy(kind, saved, w.spec);
    if (gone) {
        return {
            error: `This would drop or change ${gone.length} expectation(s) of the saved test "${w.name}" (${gone.slice(0, 5).join(', ')}).`,
            _fixHint: 'Keep every saved expectation and only add. A change of what a test expects is a proposal: app_propose_expectation, which a person confirms.',
        };
    }
    const intentChanged = !!existing.confirmedBy && w.intent !== null && w.intent !== existing.intent;
    const changed = [...kind.changedParts(w.def, w.target, saved, w.spec), ...(intentChanged ? ['the confirmed intent'] : [])];
    if (!changed.length) return null;
    if (failedDraftControl !== undefined && existing.kind === 'component' && !existing.confirmedBy
        && (w.intent === null || w.intent === existing.intent) && repairedLabel(saved, w.spec, failedDraftControl)) return null;
    return {
        error: `This would change what the saved test "${w.name}" runs with (${changed.slice(0, 5).join(', ')}).`,
        _fixHint: 'Keep the scope, every saved mock answer and a confirmed intent as they are; you may add expectations and mocks of steps that had none. A person changes the rest in the Tests tab of the editor.',
    };
}
