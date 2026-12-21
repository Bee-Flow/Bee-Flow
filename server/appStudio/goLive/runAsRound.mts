// @typecheck strict
/**
 * "Run all" of the Tests view as the round of the check before publication (gate.mts): the owner
 * ran every test of the app on the draft, so the publish dialog shows that result with its time and
 * publishing reuses it instead of running every test again.
 */
import { defaultGateDeps, gather } from './gate.mts';
import type { GateDeps, PublishInput } from './gate.mts';
import { roundOfThisVersion } from './roundVersion.mts';
import { buildReport, reportTests } from './report.mts';
import type { RoundResult } from './report.mts';

type Obj = Record<string, unknown>;

/** The verdicts a run of every test leaves as the report of its version (the rest is no verdict). */
const KEPT_VERDICTS = new Set(['passed', 'failed', 'error']);

/**
 * Runs `run` (every test of the app on the draft, as the full round does) and keeps its verdict as
 * the report of the draft's fingerprint. The fingerprint is read before the run, so the report
 * names the version the run read: a draft changed since has another fingerprint and gets no report
 * from this run. Nothing is kept while a round runs (its end decides), nor for a run without a
 * verdict (infra, nothing ran) or with a test that did not run.
 */
export async function runAsRound(input: PublishInput, run: () => Promise<Obj>, deps: GateDeps = defaultGateDeps()): Promise<Obj> {
    const c = await gather(input, deps).catch(() => null);
    const out = await run();
    if (!c || typeof out.error === 'string' || !KEPT_VERDICTS.has(String(out.verdict))) return out;
    if ((await deps.runningRound(c.app.id)).running) return out;
    const tests = Array.isArray(out.tests) ? out.tests as Obj[] : [];
    if (tests.some((t) => t.status === 'not_run')) return out;
    const round: RoundResult = {
        verdict: out.verdict as RoundResult['verdict'], retried: false,
        ...(typeof out.definitionVersion === 'number' ? { definitionVersion: out.definitionVersion } : {}),
        ...(typeof out.releaseId === 'string' ? { releaseId: out.releaseId } : {}),
        tests: reportTests(tests, new Map(c.tests.map((t) => [t.id, t.revision])), new Set(c.impact.affected.tests.map((t) => t.id))),
    };
    if (!await roundOfThisVersion(c, round, deps)) return out;
    await deps.reports().saveReport(c.app.id, {
        fingerprint: c.fingerprint, tier: 'full', verdict: round.verdict, createdBy: input.actorId, platformVersion: deps.platform(),
        report: buildReport({ tier: 'full', fingerprint: c.fingerprint, parts: c.parts, platformVersion: deps.platform(), round }),
    });
    return out;
}
