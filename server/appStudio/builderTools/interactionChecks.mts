/** A successful preview of another action, placement or viewport cannot settle
 * an earlier failed check. Keep these records only in the pending proposal. */
import { frameAppData } from '../builderPrompt/appDataFrame.mts';
import { MAX_COMPONENT_STEPS } from '../testJourney.mts';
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
        return (i === step - 1) ? op : [op, value[op]];
    });
}

function sameCheck(failed: FailedProbe, args: Obj, reply: Obj, scope: string) {
    if (failed.scope !== scope && !(failed.invalid && !failed.component)) return false;
    if (reply.unavailable) return failed.invalid;
    return !!reply.drawn && failed.path === JSON.stringify(pathThrough(args, failed.step));
}

export function noteInteraction(draft: VisualDraft, args: Obj, reply: Obj) {
    const component = string(args.component);
    const viewport = string(args.viewport) || 'desktop';
    const scope = JSON.stringify([component, string(args.nodeId), viewport]);
    if (!checkFailed(reply)) {
        for (const [key, failed] of draft.probes) {
            if (sameCheck(failed, args, reply, scope)) draft.probes.delete(key);
        }
        return;
    }
    const step = typeof reply.failedStep === 'number' ? reply.failedStep : 0;
    const path = JSON.stringify(pathThrough(args, step));
    const invalid = !!reply.error;
    const key = JSON.stringify([scope, path, invalid]);
    const detail = JSON.stringify({
        component, viewport, nodeId: string(args.nodeId), step,
        attempted: stepsOf(args), problem: string(reply.error || reply.content).slice(0, 600),
        visibleText: string(reply.text).slice(0, 350),
    }).slice(0, 2200);
    draft.probes.set(key, { component, scope, step, path, invalid, detail });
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
