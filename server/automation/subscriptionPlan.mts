/** Keep deliveries, provider registrations, and polling positions for an
 * unchanged listener when a sibling changes. Identity includes permissions:
 * a transferred or reconfigured listener always gets a new registration.
 */
import { isDeepStrictEqual } from 'node:util';

type Spec = {
    automationId: string;
    userId: string;
    triggerStepId?: string | null;
    provider: string;
    eventType: string;
    mode: string;
    filter?: unknown;
};
type Watch = Spec & { id: string; lastCursor?: string | null };

function unchanged(row: Watch, spec: Spec): boolean {
    return row.automationId === spec.automationId && row.userId === spec.userId
        && row.provider === spec.provider && row.eventType === spec.eventType
        && row.mode === spec.mode && row.triggerStepId === spec.triggerStepId
        && isDeepStrictEqual(row.filter ?? null, spec.filter ?? null);
}

export function diffSubscriptions(current: Watch[], wanted: Spec[]) {
    const keep = new Set<string>();
    const missing: Spec[] = [];
    for (const spec of wanted) {
        const row = current.find(s => !keep.has(s.id) && unchanged(s, spec));
        if (row) keep.add(row.id);
        else missing.push(spec);
    }
    return { keep: [...keep], missing };
}

/** Changed filters retain the position on the same stream. An old primary
 * subscription may have no triggerStepId, but never carry another owner's
 * position forward.
 */
export function priorCursor(prior: Watch[], spec: Spec) {
    const same = prior.find(s => (!s.userId || s.userId === spec.userId) && s.provider === spec.provider
        && s.eventType === spec.eventType && (!s.triggerStepId || s.triggerStepId === spec.triggerStepId));
    return same?.lastCursor ?? null;
}
