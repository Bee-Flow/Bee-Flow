/** The screenshot, component renderer and automatic checks share one browser
 * allowance. Reservations and prior results only exist in the private turn. */
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import { visualDraft, type VisualDraft } from '../code/visualDraft.mts';
import { MAX_RENDERS_PER_TURN, takeTurnRender, TURN_RENDERS_SPENT } from '../screenRenderer.mts';
import { retriesProbe } from './interactionChecks.mts';

type Obj = Record<string, unknown>;
type Wrap = { _screenshotsThisTurn?: number };
const RESERVED = 'Use the remaining preview to retry the failed interaction with app_code_render on the same component, placement and viewport. Repeat the path through the failed step. A screenshot cannot verify it.';
const seen = new WeakMap<VisualDraft, Map<string, Obj>>();

export function previewsLeft(wrap: Wrap) {
    return Math.max(0, MAX_RENDERS_PER_TURN - (wrap._screenshotsThisTurn || 0));
}

/** The same predicate determines whether a call may use the last slot and
 * whether a real, successful render of that path can clear a failure. */
export function claimPreview(wrap: Wrap, args?: Obj) {
    const left = previewsLeft(wrap);
    if (!left) return { content: TURN_RENDERS_SPENT, previewSpent: true };
    const probes = visualDraft(wrap)?.probes;
    if (probes?.size && left <= probes.size && !(args && [...probes.values()].some(p => retriesProbe(p, args)))) {
        return { content: RESERVED, previewReserved: true };
    }
    takeTurnRender(wrap);
    return null;
}

/** Only for offline, verified React previews. No live data, image bytes, test
 * verdicts or cross-proposal cache. A previous draw cannot pass a new probe. */
export function previousPreview(wrap: object, keyParts: unknown[], args?: Obj) {
    const draft = visualDraft(wrap);
    if (!draft) return null;
    const cache = seen.get(draft) ?? new Map<string, Obj>();
    seen.set(draft, cache);
    const key = hashDefinition(keyParts);
    const previous = cache.get(key);
    const pending = args && [...draft.probes.values()].some(p => retriesProbe(p, args));
    const repeat = previous && !!previous.failedStep === !!pending ? {
        ...previous, previewRepeated: true,
        content: 'Already checked this exact version and input. No new preview was taken. '
            + (previous.failedStep ? 'Repair the component or correct the step before retrying. ' : 'Use the previous result. ')
            + String(previous.content ?? '').slice(0, 1000),
    } : undefined;
    return {
        repeat,
        remember(result: Obj) {
            // At most one entry per paid draw, and no server-side image URL.
            const { content, drawn, text, failedStep, calls } = result;
            cache.set(key, { content: String(content ?? '').slice(0, 1600), drawn, text, failedStep,
                calls: Array.isArray(calls) ? calls.slice(0, 20) : undefined });
        },
    };
}
