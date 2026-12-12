/**
 * The baseline of a screen test, read, proposed and approved (the text and its rules are
 * ./baselines.mts). Who may do what:
 *
 *   read      the app's editors: the approved look, the proposed one (a run that found no baseline or
 *             a different look puts it there, so does the assistant) and whether the difference is
 *             only the platform's
 *   propose   the app's editors and the assistant (app_propose_baseline): the test runs once and its
 *             drawing waits as a proposal; nothing a test judges by changes
 *   approve   a person, in the Tests view (a route) or on the card of the assistant's proposal after
 *             they answered it: the proposal becomes the baseline and the revision goes up
 *
 * The assistant never approves: no tool here approves, and the route is a person's session.
 */

import { isObject } from '../mcpRunActionPolicy.mts';
import { baselineStore, compareDrawing } from './baselines.mts';
import { defaultTestDeps, editableApp, runTests } from './runTests.mts';
import type { Obj, TestDeps } from './testTypes.mts';
import type { TestRow } from '../../stores/studioApp/tests.mts';

type Fail = { error: string; status?: number; key?: string };

const hasBaseline = (t: TestRow): boolean => (t.kind === 'screen' || t.kind === 'public') && isObject(t.target) && typeof t.target.screenId === 'string' && t.spec.baseline === true;

async function testOf(deps: TestDeps, appId: string, testId: string, userId: string): Promise<{ app: { id: string }; test: TestRow } | Fail> {
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    const test = await deps.store().getTest(app.id, testId);
    if (!test) return { error: 'Test not found.', status: 404 };
    if (!hasBaseline(test)) return { error: 'This test does not compare a screen with a baseline (a screen test with baseline: true does).', status: 400, key: 'studio_tests.err_no_baseline_test' };
    return { app, test };
}

/** The baseline of a test for the Tests view: both looks as text, and whether the difference is the platform's alone. */
export async function readBaseline(appId: string, testId: string, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const got = await testOf(deps, appId, testId, userId);
    if ('error' in got) return got;
    const row = await baselineStore().getBaseline(got.app.id, testId);
    const platformOnly = !!row?.approved && !!row.proposed && compareDrawing(row.approved, row.proposed) === 'platform';
    return {
        ok: true,
        revision: row?.revision ?? 0,
        approved: row?.approved ? { snapshot: row.approved.snapshot, at: row.approved.at } : null,
        proposed: row?.proposed ? { snapshot: row.proposed.snapshot, at: row.proposed.at, byAssistant: row.proposed.by === null ? null : true } : null,
        platformOnly,
    };
}

/** A person approves what is proposed. `revision` is the one they looked at: a baseline that moved since is refused. */
export async function approveBaseline(appId: string, testId: string, userId: string, revision: number | undefined, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const got = await testOf(deps, appId, testId, userId);
    if ('error' in got) return got;
    const out = await baselineStore().approveProposal(got.app.id, testId, userId, revision);
    if (out === 'stale') return { error: 'The baseline changed since you looked at it: read it again.', status: 409, key: 'studio_tests.err_baseline_stale' };
    if (out === null) return { error: 'There is no new look waiting for approval: run the test first.', status: 409, key: 'studio_tests.err_baseline_nothing' };
    return { ok: true, revision: out };
}

/** A person turns a proposal down. */
export async function dropBaselineProposal(appId: string, testId: string, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const got = await testOf(deps, appId, testId, userId);
    if ('error' in got) return got;
    return { ok: true, dropped: await baselineStore().dropProposal(got.app.id, testId) };
}

/**
 * app_propose_baseline: the test runs once and its drawing waits as a proposal (the run puts it there).
 * Nothing is approved. `prompt` is the one-line question of the card a person answers.
 */
export async function proposeBaseline(args: unknown, userId: string, deps: TestDeps = defaultTestDeps()): Promise<Obj> {
    const a = isObject(args) ? args : {};
    const appId = typeof a.appId === 'string' ? a.appId.trim() : '';
    const testRef = typeof a.testId === 'string' ? a.testId.trim() : '';
    if (!appId || !testRef) return { error: 'app_propose_baseline needs the appId and the testId of a screen test (app_list_tests).' };
    const app = await editableApp(deps, appId, userId);
    if ('error' in app) return app;
    const test = (await deps.store().listTests(app.id)).find((t) => t.id === testRef || t.name === testRef);
    if (!test) return { error: 'Test not found.', status: 404 };
    const got = await testOf(deps, appId, test.id, userId);
    if ('error' in got) return got;
    const report = await runTests({ appId, only: [test.id] }, userId, deps);
    return proposalOf(app.id, test, report);
}

/** What the run of the test left: the card to answer, or why there is nothing to propose. */
async function proposalOf(appId: string, test: TestRow, report: Obj): Promise<Obj> {
    const row = await baselineStore().getBaseline(appId, test.id);
    if (!row?.proposed) {
        const first = Array.isArray(report.tests) && isObject(report.tests[0]) ? report.tests[0] : {};
        const why = String(first.error ?? first.status ?? '');
        return { error: row?.approved ? 'The screen looks like its baseline: there is nothing to propose.' : `The screen could not be drawn, so nothing is proposed${why ? ` (${why.slice(0, 200)})` : ''}.` };
    }
    return {
        ok: true, baseline: { testId: test.id, test: test.name, revision: row.revision },
        prompt: row.approved ? `Approve the new look of the screen in the test "${test.name}" as its baseline?` : `Approve how the screen looks now as the baseline of the test "${test.name}"?`,
    };
}

/** The tool over MCP: it proposes like the builder does. */
export const proposeBaselineTool = proposeBaseline;
