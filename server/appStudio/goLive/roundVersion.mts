/**
 * Whether the check's own round ran on the version its report would name (./gate.mts): the draft's
 * version (when the run says it), exactly the tests the fingerprint was read from at their
 * revisions, and the same data model. A save, a changed test or a model change between the
 * fingerprint and the run gets no report.
 */

import type { Context, GateDeps } from './gate.mts';
import type { RoundResult } from './report.mts';

type Obj = Record<string, unknown>;

const stableText = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x as Obj).sort().map((k) => [k, (x as Obj)[k]])) : x));

/** See the header. */
export async function roundOfThisVersion(c: Context, round: RoundResult, deps: GateDeps): Promise<boolean> {
    const version = c.app.definitionVersion;
    if (typeof round.definitionVersion === 'number' && typeof version === 'number' && round.definitionVersion !== version) return false;
    if (round.tests.length !== c.tests.length) return false;
    const revisions = new Map(c.tests.map((t) => [t.id, t.revision]));
    if (!round.tests.every((t) => revisions.get(t.id) === t.revision)) return false;
    return stableText(await deps.loadModel(c.app.id, c.app.userId)) === stableText(c.model);
}
