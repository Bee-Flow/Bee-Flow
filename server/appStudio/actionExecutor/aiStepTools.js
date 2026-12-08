// @typecheck strict
'use strict';

/**
 * The closed-over tools of a native AI step (ai_generate, ai_extract), in the order the model
 * sees them: the dataset tools (aiDatasetTools.mts), web search behind the app's own switch
 * (../aiWebSearch.mts), and lookup_table over the tables the step lists (aiTableLookup.mts).
 * Each part adds nothing when the step does not ask for it.
 *
 * The .mts modules are required by a variable path, like aiSteps.js does: agent-hub's typecheck
 * follows literal requires, and those modules import their siblings with the .mts extension.
 */

const AI_DATASET_TOOLS = './aiDatasetTools.mts';
const AI_WEB_SEARCH = '../aiWebSearch.mts';
const AI_TABLE_LOOKUP = './aiTableLookup.mts';

/**
 * @typedef {{ def: Record<string, unknown>, execute: (args?: Record<string, unknown>) => Promise<unknown> }} StepTool
 * @typedef {{ calls: number, lookups: number }} LookupStats
 * @typedef {{ tools: StepTool[], promptLine: string, lookupStats?: LookupStats | null }} StepTools
 */

/**
 * The step's tools and the prompt lines that name them. Throws when the step asks for a tool it
 * cannot have (web search switched off, a table the app does not have).
 * @param {unknown} app
 * @param {unknown} model
 * @param {Record<string, unknown>} step
 * @param {Record<string, unknown>} ctx
 * @param {(binding: unknown) => unknown} resolve  the step's binding resolver
 * @returns {Promise<StepTools>}
 */
async function buildStepTools(app, model, step, ctx, resolve) {
    const datasets = await require(AI_DATASET_TOOLS).buildDatasetTools(app, step, ctx, resolve);
    const web = await require(AI_WEB_SEARCH).withWebSearchTools(datasets, app, step, ctx);
    return require(AI_TABLE_LOOKUP).withTableLookupTools(web, app, model, step, ctx);
}

/**
 * `{ lookups: <n> }` for a step result once lookup_table ran, so a run log shows the AI looked
 * something up; nothing otherwise.
 * @param {StepTools} tools
 * @returns {{ lookups?: number }}
 */
function lookupsOf(tools) {
    return tools.lookupStats && tools.lookupStats.calls ? { lookups: tools.lookupStats.lookups } : {};
}

module.exports = { buildStepTools, lookupsOf };
