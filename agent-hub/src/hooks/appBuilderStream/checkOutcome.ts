/** A compact outcome shared by incoming events and saved replies. No rendered app values. */
const verdicts = ['passed', 'failed', 'infra', 'error', 'not_run'] as const;
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function checkOutcome(v: unknown) {
    if (!object(v) || !object(v.summary)) return null;
    const verdict = verdicts.find(option => option === v.verdict);
    if (!verdict) return null;
    const { passed, total } = v.summary;
    return {
        scope: v.scope === 'component' ? 'component' : v.scope === 'full' ? 'full' : 'fast',
        proposal: v.proposal === 'saved' || v.proposal === 'discarded' ? v.proposal : undefined,
        verdict, changed: v.changed === true, summary: { passed: count(passed), total: count(total) },
    };
}
