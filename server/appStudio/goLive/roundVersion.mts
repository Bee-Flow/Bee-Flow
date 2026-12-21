/** The run's own inputs and those still current must both agree with the requested release. */
import type { Context, GateDeps } from './gate.mts';
import type { RoundResult } from './report.mts';
import { readRelease, releaseOf } from './release.mts';
import { withTestSet } from './fingerprint.mts';

function complete(c: Context, round: RoundResult): boolean {
    if (round.tests.length !== c.tests.length) return false;
    const revisions = new Map(c.tests.map((t) => [t.id, t.revision]));
    for (const test of round.tests) {
        if (test.revision !== revisions.get(test.id) || !revisions.delete(test.id)) return false;
        if (round.verdict === 'passed' && test.status !== 'passed') return false;
    }
    return revisions.size === 0;
}

export async function roundOfThisVersion(c: Context, round: RoundResult, deps: GateDeps, stillCurrent?: () => Promise<boolean>): Promise<boolean> {
    const { app, def } = c;
    if (typeof round.definitionVersion === 'number' && typeof app.definitionVersion === 'number' && round.definitionVersion !== app.definitionVersion) return false;
    if ((round.releaseId || deps.projectPolicy) && round.releaseId !== c.releaseId) return false;
    if (!complete(c, round)) return false;
    if (stillCurrent && !await stillCurrent()) return false;
    const [model, tests, { release }] = await Promise.all([
        deps.loadModel(app.id, app.userId), deps.listTests(app.id), readRelease(app, def, c.release.scope, deps),
    ]);
    return withTestSet(releaseOf(def, model, release).parts, tests).fingerprint === c.fingerprint;
}
