/**
 * App Studio builder: the in-product run and test tools (app_run_action, app_save_test,
 * app_run_tests, app_list_runs, app_get_run in builderTools/tools/). They are the Studio MCP
 * tools of the same name, reused as they are (mcpRunAction.mts, appTests/runTests.mts,
 * mcpRunLog.mts), with three differences:
 *
 *   - DRY RUN ONLY. app_run_action refuses any dryRun but true before it reads anything, and
 *     always hands the MCP entry dryRun: true. A dry run writes no row and sends no mail (the MCP
 *     host's decideStep and its one executor choke point); app_run_tests is a dry run already.
 *     A live run stays an MCP call by the owner.
 *   - The app is the builder's own draft (draftWrap.appId), never an id from the model, and a run
 *     is pinned to the draft version the builder holds (expectVersion), so it tests what the
 *     builder just built.
 *   - Answers are sized for the builder (resultFit.mts) and worded for it; audit rows are named
 *     studio_app_builder_*.
 *
 * Access is the MCP rule, taken at call time: app_run_action is for the app owner only, since a run
 * uses the owner's mailbox, connectors and AI budget; app_run_tests runs in the app's test twin,
 * where nothing acts as the owner, so whoever may edit the app runs it (appTests/runTests.mts);
 * saving a test and reading the run log need edit access. Runs are logged in the app's run log
 * like an MCP test run.
 */

import { createRequire } from 'node:module';
import { defaultDeps, runAction } from '../mcpRunAction.mts';
import type { App, RunDeps } from '../mcpRunAction.mts';
import { defaultTestDeps, listTests, runTests, saveTest, upsertTest } from '../appTests/runTests.mts';
import type { TestDeps } from '../appTests/runTests.mts';
import type { TestStatus } from '../appTests/testTypes.mts';
import { applyProposal, prepareProposal } from '../appTests/proposals.mts';
import { approveBaseline, proposeBaseline } from '../appTests/baselineApproval.mts';
import { getRun, listRuns } from '../mcpRunLog.mts';
import type { RunLogDeps } from '../mcpRunLog.mts';
import { fitToolResult } from './resultFit.mts';
import { claimPreview } from './previewBudget.mts';
import { proposalChecks } from './visualChecks.mts';
import { visualDraft } from '../code/visualDraft.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Draft = { userId?: unknown; appId?: unknown; version?: unknown };

export type BuilderRunDeps = { run: RunDeps; tests: TestDeps; runLog?: RunLogDeps };

type Need = 'owner' | 'editor';

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

async function builderAudit(event: string, entry: Obj, app: App, userId: string): Promise<void> {
    try {
        await nodeRequire('../../stores/userStore').logAccessAudit(
            event, 'studio_app', app.id, userId, null, { appName: app.name || null, ...entry }, app.organizationId || null,
        );
    } catch (e) {
        nodeRequire('../../telemetry/log').warn(`[studio-builder] could not record ${event}: ${(e as Error)?.message}`);
    }
}

/** The MCP deps with the builder's audit names. */
export function builderRunDeps(): BuilderRunDeps {
    const run: RunDeps = { ...defaultDeps(), audit: (entry, app, userId) => builderAudit(`studio_app_builder_run_action_${entry.dryRun ? 'dry' : 'live'}`, entry, app, userId) };
    const tests: TestDeps = { ...defaultTestDeps(), run, audit: (event, entry, app, userId) => builderAudit(event.replace('studio_app_', 'studio_app_builder_'), entry, app, userId) };
    return { run, tests };
}

/** The draft's app and caller, or the refusal. */
function draftTarget(draftWrap: unknown): { appId: string; userId: string } | Obj {
    const d = (isObject(draftWrap) ? draftWrap : {}) as Draft;
    const userId = typeof d.userId === 'string' ? d.userId : '';
    const appId = typeof d.appId === 'string' ? d.appId : '';
    if (!appId || !userId) {
        return { error: 'The app is not saved yet, so there is nothing to run.', _fixHint: 'Build the action first (app_set_action saves the app), then call this tool again.' };
    }
    return { appId, userId };
}

/** The access rule of the MCP tool, worded for the builder. Read at call time. */
async function refusal(deps: RunDeps, appId: string, userId: string, need: Need, tool: string): Promise<Obj | null> {
    let app: App | null = null;
    try { app = await deps.getApp(appId); } catch { app = null; }
    if (!app || !deps.canWrite(app, userId)) return { error: 'This app could not be read for you any more.', _fixHint: 'Reload the App Studio page; you may have lost edit access.' };
    if (need === 'owner' && app.userId !== userId) {
        return {
            error: `${tool} runs the app as its owner, so only the owner can use it: a run uses the owner's mailbox, connectors and AI budget.`,
            _fixHint: 'Check the pieces with app_dry_run instead, or ask the owner to run the test.',
        };
    }
    return null;
}

/** The MCP arguments: the model's, with the draft's app and nothing it may not choose. */
function mcpArgs(args: unknown, appId: string, keys: readonly string[]): Obj {
    const a = isObject(args) ? args : {};
    const out: Obj = { appId };
    for (const k of keys) if (a[k] !== undefined) out[k] = a[k];
    return out;
}

/**
 * The arguments of a test write, every one passed on so the write refuses one it does not know by
 * name (a dropped part would make the test check less than it seems); the app is the draft's.
 */
function writeArgs(args: unknown, appId: string): Obj {
    return { ...(isObject(args) ? args : {}), appId };
}

/** dryRun may be left out or be true; anything else is refused before anything is read. */
export function liveRunRefusal(args: unknown): Obj | null {
    const a = isObject(args) ? args : {};
    if (!Object.hasOwn(a, 'dryRun') || a.dryRun === true || a.dryRun === undefined) return null;
    return {
        error: 'In the builder app_run_action only does a dry run: nothing is written and nothing is sent.',
        _fixHint: 'Leave dryRun out. A real run is started by the app owner from the app itself.',
    };
}

export async function builderRunAction(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const live = liveRunRefusal(args);
    if (live) return live;
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'owner', 'app_run_action');
    if (denied) return denied;
    const version = (draftWrap as Draft).version;
    const call = { ...mcpArgs(args, String(target.appId), ['actionId', 'scope', 'mock']), dryRun: true, ...(Number.isInteger(version) ? { expectVersion: version } : {}) };
    const run = proposalChecks(draftWrap, { ...deps.tests, run: deps.run }).run;
    return fitToolResult(await runAction(call, String(target.userId), run) as Obj);
}

export async function builderSaveTest(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_save_test');
    if (denied) return denied;
    return fitToolResult(await saveTest(writeArgs(args, String(target.appId)), String(target.userId), proposalChecks(draftWrap, deps.tests)));
}

// Compact tool replies and long diagnostics may omit test ids. Keep the
// complete status list local to this result, outside the transcript and model.
const checksByResult = new WeakMap<object, ReadonlyMap<string, TestStatus>>();
export function checkedTests(result: object) {
    return checksByResult.get(result);
}

export async function builderRunTests(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    // A run happens in the app's test twin, where nothing acts as the owner: an editor runs it (the
    // runner refuses anyone but the owner on a server without a twin).
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_run_tests');
    if (denied) return denied;
    const checks = proposalChecks(draftWrap, deps.tests);
    const statuses = new Map<string, TestStatus>();
    const result = fitToolResult(await runTests(writeArgs(args, String(target.appId)), String(target.userId), {
        ...checks, recordProposalResult: test => {
            checks.recordProposalResult?.(test);
            statuses.set(test.id, test.status);
        },
    }));
    if (!result.error) checksByResult.set(result, statuses);
    return result;
}

/**
 * app_propose_baseline in the builder: the screen test runs once and its drawing waits as a proposal
 * (appTests/baselineApproval.mts); the loop holds it as a card a person answers.
 */
export async function builderProposeBaseline(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_propose_baseline');
    if (denied) return denied;
    return fitToolResult(await proposeBaseline(mcpArgs(args, String(target.appId), ['testId']), String(target.userId), deps.tests));
}

/** The person answered the card of a proposed baseline with "apply": it becomes the baseline, as their approval. */
export async function applyHeldBaseline(draftWrap: unknown, held: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const h = held !== null && typeof held === 'object' ? held as Obj : {};
    return approveBaseline(String(target.appId), String(h.testId ?? ''), String(target.userId), typeof h.revision === 'number' ? h.revision : undefined, deps.tests);
}

/** app_propose_test_data in the builder: edge rows and the frame of each table, from the data model alone. */
export async function builderProposeTestData(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_propose_test_data');
    if (denied) return denied;
    const { proposeTestDataTool } = nodeRequire('../appTests/testData.mts') as typeof import('../appTests/testData.mts');
    return fitToolResult(await proposeTestDataTool(mcpArgs(args, String(target.appId), ['tables', 'rows']), String(target.userId), deps.tests));
}

/** app_upsert_test_data in the builder: the AI writes test data (rows per table, personas), never a row of the app. */
export async function builderUpsertTestData(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_upsert_test_data');
    if (denied) return denied;
    const { upsertTestDataTool } = nodeRequire('../appTests/testData.mts') as typeof import('../appTests/testData.mts');
    return fitToolResult(await upsertTestDataTool(mcpArgs(args, String(target.appId), ['set', 'rows', 'personas']), String(target.userId), deps.tests));
}

export async function builderListTests(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_list_tests');
    if (denied) return denied;
    return fitToolResult(await listTests(writeArgs(args, String(target.appId)), String(target.userId), proposalChecks(draftWrap, deps.tests)));
}

/** Report just the checks, never the rendered text, sample rows or mock responses. */
function componentFeedback(result: Obj, id: string): Obj {
    const test = Array.isArray(result.tests) ? result.tests[0] : null;
    if (!isObject(test)) return { status: 'not_run', hint: 'Saved. Verification was unavailable. Check access, limits and the latest revision before retrying.' };
    if (test.status === 'passed') return { status: 'passed' };
    const failed = Array.isArray(test.failures) ? test.failures.filter(isObject).map(({ path, op }) => ({ path, op })) : [];
    const retry = `app_run_tests {only:[${JSON.stringify(id)}]}`;
    const hint = test.status === 'failed'
        ? `Verify exact accessible names via app_code_render. For your new draft test only, correct a failed click or fill label via app_upsert_test. Keep assertions unchanged. Repair the component with app_code_edit if needed, then rerun ${retry}.`
        : `Saved without a passing result. Check renderer availability and build status, then retry ${retry}.`;
    return { status: test.status, ...(test.code ? { code: test.code } : {}), failed, hint };
}

/** One isolated component test on save, within both the current turn and test runner budgets. */
async function checkSavedComponent(saved: Obj, wrap: Obj, deps: TestDeps): Promise<Obj> {
    const t = saved.test;
    if (!isObject(t) || t.kind !== 'component' || typeof t.id !== 'string' || typeof t.revision !== 'number') return saved;
    const spent = claimPreview(wrap);
    if (spent) {
        // A staged test is still mandatory. The proposal gate runs it with
        // the other pending revisions once interaction repairs are complete.
        const deferred = visualDraft(wrap)?.tests.size;
        const hint = spent.content + (deferred ? ' The pending test will run before saving. Do not write it again.' : '');
        return { ...saved, verification: { status: 'not_run', hint, ...(deferred && { deferred: true }) } };
    }
    try {
        const result = await runTests({ appId: wrap.appId, tier: 'full', only: [t.id] }, String(wrap.userId), deps, { kind: 'component', id: t.id, revision: t.revision });
        const verification = componentFeedback(result, t.id);
        return { ...saved, test: { ...t, status: verification.status }, verification };
    } catch {
        // A renderer or store failure after the write must not send the model into a second save.
        return { ...saved, verification: { status: 'not_run', hint: 'Saved. Verification failed to finish. Retry with app_run_tests.' } };
    }
}

/** app_upsert_test in the builder: written by the AI, so it adds to a saved test and never takes away. */
export async function builderUpsertTest(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_upsert_test');
    if (denied) return denied;
    const checks = proposalChecks(draftWrap, deps.tests);
    const saved = await upsertTest(writeArgs(args, String(target.appId)), String(target.userId), checks, 'ai');
    return fitToolResult(saved.ok && isObject(draftWrap) ? await checkSavedComponent(saved, draftWrap, checks) : saved);
}

/**
 * app_propose_expectation in the builder: checks the proposal and gives it back with its card
 * question. Nothing changes here: the build loop holds it for the person (heldChanges.mts).
 */
export async function builderProposeExpectation(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_propose_expectation');
    if (denied) return denied;
    return prepareProposal(mcpArgs(args, String(target.appId), ['cause', 'changes']), String(target.userId), deps.tests);
}

/** The person confirmed a held proposal: apply it as their save. */
export async function applyHeldProposal(draftWrap: unknown, held: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    return applyProposal(String(target.appId), held, String(target.userId), deps.tests);
}

export async function builderListRuns(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_list_runs');
    if (denied) return denied;
    return fitToolResult(await listRuns(mcpArgs(args, String(target.appId), ['actionId', 'status', 'origin', 'user', 'since', 'limit', 'cursor']), String(target.userId), deps.runLog));
}

export async function builderGetRun(draftWrap: unknown, args: unknown, deps: BuilderRunDeps = builderRunDeps()): Promise<Obj> {
    const target = draftTarget(draftWrap);
    if ('error' in target) return target;
    const denied = await refusal(deps.run, String(target.appId), String(target.userId), 'editor', 'app_get_run');
    if (denied) return denied;
    return fitToolResult(await getRun(mcpArgs(args, String(target.appId), ['runId']), String(target.userId), deps.runLog));
}
