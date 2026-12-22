/**
 * App Studio Builder: the [TEST REPORT] note at the end of a turn.
 *
 * The build loop records the last app_run_tests outcome of the turn (noteTestRun). When the turn
 * ends, renderTestReport writes one machine note from it: the verdict and counts, the first
 * failures, and whether the app changed after that run. The route sends it to the chat
 * (`test_report`) and keeps it in the session snapshot; the next turn reads it as a machine note,
 * stripped from the history like the other notes (turnLoop.js MACHINE_PREFIXES).
 * A turn that changed the app and ran no test says so. Nothing here calls a model.
 *
 * A failure is kept as its test name and the path that failed (or the error code), never the value
 * the run read or produced: that value is stored app text. The test name and path are app text
 * too, so the failure lines go to the model only inside the `<app-data>` frame
 * (../../../appStudio/builderPrompt/appDataFrame.mts).
 */

import { createRequire } from 'node:module';
import { frameAppData } from '../../../appStudio/builderPrompt/appDataFrame.mts';

const nodeRequire = createRequire(import.meta.url);
const { TEST_REPORT_PREFIX } = nodeRequire('./turnLoop') as { TEST_REPORT_PREFIX: string };

type Obj = Record<string, unknown>;

/** The last test round of the turn, as the loop saw it. */
export type TurnTestRun = { proposal?: 'saved' | 'discarded'; verdict: string; scope?: 'component' | 'full'; summary: Record<string, number>; failures: string[]; mutationsBefore: number };
type TurnLike = { testRun?: TurnTestRun | null; testRepairRequested?: boolean; mutatingToolCalls: number; builtThisTurn: boolean };

/** A structural validation or a save says nothing about a failing test. */
export function unresolvedTests(turn: TurnLike) {
    const run = turn.testRun;
    if (!run) return turn.testRepairRequested ? { key: 'studio_conversation.tests_not_run' } : undefined;
    if (run.scope === 'component' || run.proposal) return;
    if (turn.mutatingToolCalls > run.mutationsBefore) return { key: 'studio_conversation.tests_stale' };
    if (run.verdict === 'passed') return;
    if (!run.summary.total || run.verdict === 'not_run') return { key: 'studio_conversation.tests_not_run' };
    return { key: 'studio_conversation.tests_open', vars: { passed: run.summary.passed ?? 0, total: run.summary.total } };
}

const MAX_FAILURES = 5;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');

/** One failure as its test name and what failed: the path, or the error code. Never the value. */
function failureLine(f: Obj): string {
    const name = text(f.test, 120) || 'a test';
    const path = text(f.path, 160);
    if (path) return `${name}: ${path} failed`;
    return `${name}: ${text(f.code, 60) || 'error'}`;
}

/** Keep the same bounded report for the latest isolated check. A successful write is not a pass. */
function noteComponentCheck(turn: TurnLike, result: Obj): void {
    const v = result.verification;
    if (!isObj(result.test) || result.test.kind !== 'component' || !isObj(v) || typeof v.status !== 'string') return;
    if (!['passed', 'failed', 'infra', 'error', 'not_run'].includes(v.status)) return;
    const failures = (Array.isArray(v.failed) ? v.failed : []).filter(isObj).slice(0, MAX_FAILURES);
    const name = result.test.name;
    turn.testRun = {
        scope: 'component', verdict: v.status, summary: { total: 1, [v.status === 'not_run' ? 'notRun' : v.status]: 1 },
        failures: failures.map(f => failureLine({ test: name, path: f.path })), mutationsBefore: turn.mutatingToolCalls,
    };
}

/** After a tool call, keep the latest verification separate from the save status. */
export function noteTestRun(turn: TurnLike, name: string, result: unknown): void {
    if (!isObj(result) || result.error) return;
    if (name === 'app_upsert_test') return noteComponentCheck(turn, result);
    if (name !== 'app_run_tests' || typeof result.verdict !== 'string') return;
    const summary = isObj(result.summary) ? Object.fromEntries(Object.entries(result.summary).filter(([, n]) => typeof n === 'number')) as Record<string, number> : {};
    const failures = (Array.isArray(result.failures) ? result.failures : []).filter(isObj).map(failureLine).slice(0, MAX_FAILURES);
    turn.testRun = { verdict: result.verdict, summary, failures, mutationsBefore: turn.mutatingToolCalls, ...(result.tier === 'full' ? { scope: 'full' } : {}) };
}

function counts(summary: Record<string, number>): string {
    const order = ['passed', 'failed', 'error', 'infra', 'notRun'];
    const parts = order.filter((k) => (summary[k] ?? 0) > 0).map((k) => `${summary[k]} ${k === 'notRun' ? 'not run' : k}`);
    return parts.length ? parts.join(', ') : 'no tests';
}

/** The note for the end of this turn, or null when the turn neither ran tests nor changed the app. */
export function renderTestReport(turn: TurnLike): string | null {
    const body = reportLines(turn, true);
    return body ? [TEST_REPORT_PREFIX, ...body].join('\n') : null;
}

/** The lines of the report; `framed` puts the failure lines (app text) inside the app-data frame. */
function reportLines(turn: TurnLike, framed: boolean): string[] | null {
    const run = turn.testRun ?? null;
    if (!run) return turn.builtThisTurn ? ['The app changed this turn and no test ran after the change.'] : null;
    const scope = run.scope === 'component' ? 'Latest isolated component check' : run.scope === 'full' ? 'Full-tier test selection' : 'The fast round ran this turn';
    const lines = [`${scope}: ${run.verdict} (${counts(run.summary)}).`];
    if (run.proposal) lines.push('This check covered an isolated proposal (' + run.proposal + '). It is not a publication check.');
    if (run.failures.length) {
        const failures = run.failures.map((f) => `- ${f}`).join('\n');
        lines.push(framed ? `The first failures:\n${frameAppData('app_run_tests', failures)}` : failures);
    }
    if (turn.mutatingToolCalls > run.mutationsBefore) lines.push('The app changed after that run: the tests have not run against the last change.');
    return lines;
}

/** Only the verdict and counts go into the saved chat entry. */
export function testOutcome(run: TurnTestRun, mutations: number): Obj {
    return { ...(run.proposal ? { proposal: run.proposal } : {}), scope: run.scope || 'fast', verdict: run.verdict, summary: run.summary, changed: mutations > run.mutationsBefore };
}

/** What the chat shows of it (`test_report` event): the same report, without the frame tags. */
export function testReportEvent(turn: TurnLike): Obj {
    const run = turn.testRun ?? null;
    return { text: (reportLines(turn, false) ?? []).join('\n'), ...(run ? testOutcome(run, turn.mutatingToolCalls) : { verdict: null, summary: null }) };
}
