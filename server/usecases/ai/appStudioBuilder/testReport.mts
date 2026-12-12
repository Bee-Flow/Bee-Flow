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
export type TurnTestRun = { verdict: string; summary: Record<string, number>; failures: string[]; mutationsBefore: number };
type TurnLike = { testRun?: TurnTestRun | null; mutatingToolCalls: number; builtThisTurn: boolean };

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

/** After a tool call: keep the outcome of an app_run_tests round on the turn. */
export function noteTestRun(turn: TurnLike, name: string, result: unknown): void {
    if (name !== 'app_run_tests' || !isObj(result) || result.error || typeof result.verdict !== 'string') return;
    const summary = isObj(result.summary) ? Object.fromEntries(Object.entries(result.summary).filter(([, n]) => typeof n === 'number')) as Record<string, number> : {};
    const failures = (Array.isArray(result.failures) ? result.failures : []).filter(isObj).map(failureLine).slice(0, MAX_FAILURES);
    turn.testRun = { verdict: result.verdict, summary, failures, mutationsBefore: turn.mutatingToolCalls };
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
    const lines = [`The fast round ran this turn: ${run.verdict} (${counts(run.summary)}).`];
    if (run.failures.length) {
        const failures = run.failures.map((f) => `- ${f}`).join('\n');
        lines.push(framed ? `The first failures:\n${frameAppData('app_run_tests', failures)}` : failures);
    }
    if (turn.mutatingToolCalls > run.mutationsBefore) lines.push('The app changed after that run: the tests have not run against the last change.');
    return lines;
}

/** What the chat shows of it (`test_report` event): the same report, without the frame tags. */
export function testReportEvent(turn: TurnLike): Obj {
    const run = turn.testRun ?? null;
    return { text: (reportLines(turn, false) ?? []).join('\n'), verdict: run ? run.verdict : null, summary: run ? run.summary : null };
}
