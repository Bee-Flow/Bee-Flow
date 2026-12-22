/**
 * The Studio MCP tools that never build a draft, so mcpBuilder.callTool hands them over before
 * loadDraft / applyToolCall / persistDraft. Each keeps its own access rule:
 *
 *   app_run_action                  runs an action as the owner (owner only, rate limit, report)
 *   app_list_runs / app_get_run     the run log (read-only, the app's editors, actors as references)
 *   app_list_table_jobs             the background jobs over the app's tables (read-only, as the run log)
 *   app_list_tests, app_get_test, app_delete_test, app_upsert_test (and its older name app_save_test), app_run_tests
 *                                   the app's tests (editors in a test copy, owner for raw data or runs without a copy)
 *   app_propose_expectation         always refused: a person confirms it in the editor
 *   app_propose_baseline            runs the screen test once and leaves its drawing as a proposal; a person approves it
 *   app_repair_test_data            previews or repairs the synthetic given rows of a saved action test (owner only)
 *   app_propose_test_data, app_upsert_test_data
 *                                   the app's test data (appTests/testData.mts; the app's editors)
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type ToolFn = (args: Obj, userId: string) => Promise<Obj>;

const DRAFTLESS: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
    app_run_action: ['./mcpRunAction.mts', 'runAction'],
    app_list_runs: ['./mcpRunLog.mts', 'listRuns'],
    app_get_run: ['./mcpRunLog.mts', 'getRun'],
    app_list_table_jobs: ['./mcpTableJobs.mts', 'listTableJobs'],
    app_save_test: ['./appTests/mcpTests.mts', 'legacySaveTestTool'],
    app_list_tests: ['./appTests/runTests.mts', 'listTests'],
    app_get_test: ['./appTests/mcpTests.mts', 'getTestTool'],
    app_list_test_runs: ['./appTests/mcpTests.mts', 'listTestRunsTool'],
    app_get_test_run: ['./appTests/mcpTests.mts', 'getTestRunTool'],
    app_delete_test: ['./appTests/mcpTests.mts', 'deleteTestTool'],
    app_upsert_test: ['./appTests/mcpTests.mts', 'upsertTestTool'],
    app_repair_test_data: ['./appTests/repairTestData.mts', 'repairTestData'],
    app_run_tests: ['./appTests/runTests.mts', 'runTests'],
    app_propose_expectation: ['./appTests/proposals.mts', 'proposeOverMcp'],
    app_propose_baseline: ['./appTests/baselineApproval.mts', 'proposeBaselineTool'],
    app_propose_test_data: ['./appTests/testData.mts', 'proposeTestDataTool'],
    app_upsert_test_data: ['./appTests/testData.mts', 'upsertTestDataTool'],
});

export function isDraftlessTool(name: string): boolean {
    return Object.hasOwn(DRAFTLESS, name);
}

/** The tool's answer, with the appId (already taken out of the arguments) handed back to it. */
export async function callDraftlessTool(name: string, args: Obj, appId: string, userId: string): Promise<Obj> {
    const [file, fn] = DRAFTLESS[name];
    const mod = nodeRequire(file) as Record<string, ToolFn>;
    return mod[fn]({ ...args, appId }, userId);
}
