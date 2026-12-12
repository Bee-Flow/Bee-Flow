// @typecheck strict
/**
 * "Run all" of the Tests view as the round of the check before publication (gate.mts): the owner
 * ran every test of the app on the draft, so the publish dialog shows that result with its time and
 * publishing reuses it instead of running every test again.
 */
import { defaultGateDeps, gather } from './gate.mts';
import type { Context, GateDeps, PublishInput } from './gate.mts';
import { buildReport, reportTests } from './report.mts';
import type { RoundResult } from './report.mts';

type Obj = Record<string, unknown>;

/** The verdicts a run of every test leaves as the report of its version (the rest is no verdict). */
const KEPT_VERDICTS = new Set(['passed', 'failed', 'error']);

/**
 * The run read the draft and the tests the fingerprint was read from: the same definition version
 * (when both say one), and exactly the tests of the app, each at its revision. A save or a changed
 * test between the two reads means the run is of another version than the report would name.
 */
function sameVersion(out: Obj, ran: Obj[], c: Context): boolean {
    const version = c.app.definitionVersion;
    if (typeof out.definitionVersion === 'number' && typeof version === 'number' && out.definitionVersion !== version) return false;
    if (ran.length !== c.tests.length) return false;
    const revisions = new Map(c.tests.map((t) => [t.id, t.revision]));
    return ran.every((t) => revisions.has(String(t.id)) && (t.revision === undefined || t.revision === revisions.get(String(t.id))));
}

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
    if (tests.some((t) => t.status === 'not_run') || !sameVersion(out, tests, c)) return out;
    const round: RoundResult = {
        verdict: out.verdict as RoundResult['verdict'], retried: false,
        tests: reportTests(tests, new Map(c.tests.map((t) => [t.id, t.revision])), new Set(c.impact.affected.tests.map((t) => t.id))),
    };
    await deps.reports().saveReport(c.app.id, {
        fingerprint: c.fingerprint, tier: 'full', verdict: round.verdict, createdBy: input.actorId, platformVersion: deps.platform(),
        report: buildReport({ tier: 'full', fingerprint: c.fingerprint, parts: c.parts, platformVersion: deps.platform(), round }),
    });
    return out;
}
