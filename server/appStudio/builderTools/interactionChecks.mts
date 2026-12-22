/** A successful preview of another action, placement or viewport cannot settle
 * an earlier failed check. Keep these records only in the pending proposal. */
import { frameAppData } from '../builderPrompt/appDataFrame.mts';
import { MAX_COMPONENT_STEPS, VIEWPORTS } from '../testJourney.mts';
import { isObject } from '../code/codeComponents.mts';
import type { VisualDraft, FailedProbe } from '../code/visualDraft.mts';

type Obj = Record<string, unknown>;
const string = (v: unknown) => typeof v === 'string' ? v : '';

export function checkFailed(reply: Obj) {
    return !!reply.error || !!reply.failedStep || (reply.drawn === false && !reply.unavailable);
}

function stepsOf(args: Obj): Obj[] {
    return Array.isArray(args.journey) ? args.journey.filter(isObject).slice(0, MAX_COMPONENT_STEPS) : [];
}

function stepKind(step: Obj) {
    if (step.waitFor) return 'waitFor';
    if (step.fill) return 'fill';
    return 'click';
}

// The label or assertion that could not be used may need correcting. Earlier
// steps were already working and identify the path up to that failure.
function pathThrough(args: Obj, step: number) {
    return stepsOf(args).slice(0, step).map((value, i) => {
        const op = stepKind(value);
        if (i === step - 1) return op;
        if (op === 'fill') return [op, value.fill, value.value];
        if (isObject(value.waitFor)) return [op, value.waitFor.node, value.waitFor.text];
        return [op, value[op]];
    });
}

function scopeOf(args: Obj) {
    const viewport = VIEWPORTS.includes(string(args.viewport)) ? string(args.viewport) : 'desktop';
    return JSON.stringify([string(args.component), string(args.nodeId), viewport]);
}

export function retriesProbe(failed: FailedProbe, args: Obj) {
    if (failed.invalid && (!failed.component || (failed.invalidPlacement && failed.component === args.component))) return true;
    if (failed.scope !== scopeOf(args)) return false;
    return failed.path === JSON.stringify(pathThrough(args, failed.step));
}

// Keep only bounded, validated inputs for an exact private recheck after
// a new green build. The transcript never stores fixtures or bundle keys.
const rechecks = new WeakMap<FailedProbe, { bundle: string; args: Obj }>();

function rememberInput(probe: FailedProbe, args: Obj, def: Obj) {
    if (!probe.step || probe.invalid || !isObject(def.code) || typeof def.code.bundle !== 'string') return;
    const { component, nodeId, viewport, journey, values, mocks } = args;
    const input = { component, nodeId, viewport, journey, values, mocks };
    if (JSON.stringify(input).length > 24_000) return;
    rechecks.set(probe, { bundle: def.code.bundle, args: structuredClone(input) });
}

export function changedProbe(probe: FailedProbe, def: Obj) {
    const saved = rechecks.get(probe);
    if (!saved || !isObject(def.code) || typeof def.code.bundle !== 'string' || saved.bundle === def.code.bundle) return;
    rechecks.delete(probe);
    return saved.args;
}

// A retry that reached a later step already passed its matching prefix.
// The longer path still blocks saving until it passes in full. Keep unrelated
// checks, including those on another device or with different earlier inputs.
function replaceShorterPaths(draft: VisualDraft, args: Obj, step: number) {
    for (const [key, failed] of draft.probes) {
        if (failed.step > 0 && failed.step < step && retriesProbe(failed, args)) draft.probes.delete(key);
    }
}

export function noteInteraction(draft: VisualDraft, args: Obj, reply: Obj, def: Obj) {
    // A cached result, denial or unavailable browser supplies no fresh evidence.
    if (reply.previewRepeated || reply.unavailable || reply.previewReserved || reply.previewSpent) return;
    if (!checkFailed(reply)) {
        for (const [key, failed] of draft.probes) {
            if (reply.drawn && retriesProbe(failed, args)) draft.probes.delete(key);
        }
        return;
    }
    const component = reply.invalidComponent ? '' : string(args.component);
    const viewport = string(args.viewport) || 'desktop';
    const scope = scopeOf(args);
    const step = typeof reply.failedStep === 'number' ? reply.failedStep : 0;
    if (step > 1) replaceShorterPaths(draft, args, step);
    const path = JSON.stringify(pathThrough(args, step));
    const invalid = !!reply.error;
    const key = JSON.stringify([scope, path, invalid]);
    const detail = JSON.stringify({
        component, viewport, nodeId: string(args.nodeId), step,
        problem: string(reply.error || reply.content).slice(0, 600),
        visibleText: string(reply.text).slice(0, 350), attempted: stepsOf(args),
    }).slice(0, 2200);
    const failed = { component, scope, step, path, invalid, detail, invalidPlacement: !!reply.invalidPlacement,
        mobile: viewport === 'mobile', waiting: !!stepsOf(args)[step - 1]?.waitFor };
    rememberInput(failed, args, def);
    draft.probes.set(key, failed);
}

export function interactionRepairNote(draft: VisualDraft) {
    if (!draft.probes.size) return null;
    const pending = Array.from(draft.probes.values()).filter(p => !p.asked).slice(0, 3);
    if (!pending.length) return null;
    for (const failure of pending) failure.asked = true;
    draft.repairs++;
    return '[STUDIO INTERACTION] The draft is still pending. Repair the failed preview checks before finishing. '
        + 'Use app_code_render again on the same component, placement and viewport. Repeat the successful steps '
        + 'and verify the failed step itself before any reset. Correct inaccurate labels or expectations using the user request. '
        + 'If behaviour is wrong, fix the component first. A different action or an empty preview cannot replace this check. '
        + 'Keep the requested features. Do not claim that changes were saved.\n'
        + frameAppData('app_code_render', pending.map(p => p.detail).join('\n'));
}
