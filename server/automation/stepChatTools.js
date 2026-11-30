// @typecheck strict
/**
 * Reusable Steps (kind='block') as chat/agent tools. Re-exported by
 * agentCallableTools.js, where the dispatcher finds them.
 */

const automationStore = require('../stores/automationStore');
const { sanitizeToolName } = require('./agentCallContract');
const { fallback } = require('../utils/bestEffort');
const { callerTraceOf, runnerTraceOptions } = require('./callerTrace');

// A published Step the owner marked expose_as_tool=true becomes a function
// tool, named from its title, with a JSON-schema built from its layer_input
// params. Owner-only in v1 so it runs under the caller's own identity.

/** @param {string | undefined} type */
function paramTypeToJsonSchema(type) {
    switch (type) {
        case 'number': case 'integer': return 'number';
        case 'boolean': return 'boolean';
        case 'object': return 'object';
        case 'array': return 'array';
        default: return 'string';
    }
}

/** @param {StepRow | null | undefined} step */
function stepToTool(step) {
    if (!step || !step.id) return null;
    const name = sanitizeToolName(step.title ? `step_${step.title}` : `step_${step.id}`);
    /** @type {Record<string, { type: string, description: string }>} */
    const properties = {};
    /** @type {string[]} */
    const required = [];
    for (const p of (step.params || [])) {
        if (!p || !p.name) continue;
        properties[p.name] = { type: paramTypeToJsonSchema(p.type), description: p.description || '' };
        if (p.required) required.push(p.name);
    }
    const parameters = { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false };
    return {
        type: 'function',
        function: {
            name,
            description: step.description || `Run the "${step.title || 'Untitled'}" Step.`,
            parameters,
        },
        // Routing metadata — not sent to the LLM.
        __step: { id: step.id, userId: step.ownerId },
    };
}

/**
 * The published Steps a user exposed as chat tools. v1: owner-only, so we ask
 * the store for the caller's callable Steps (org list empty → owner rows only)
 * and keep the ones flagged expose_as_tool.
 * @param {string} userId
 */
async function getStepToolsForUser(userId) {
    if (!userId) return [];
    const callable = await automationStore.getCallableStepsForUser(userId, { orgIds: [] }).catch((e) => fallback('automation/agentCallableTools:getStepToolsForUser', e, []));
    const tools = [];
    for (const s of callable) {
        if (s.ownerId !== userId || !s.exposeAsTool) continue;
        const tool = stepToTool(s);
        if (tool) tools.push(tool);
    }
    return tools;
}

/**
 * Invoke a Step tool — runs the published definition under the caller.
 * Counts as a nested automation start for the depth guard, like an agent-callable
 * automation; the caller trace rides along in the runner ctx.
 * @param {{ id: string, userId?: string }} stepMeta
 * @param {Record<string, unknown> | null | undefined} args
 * @param {import('./callerTrace').CallCtx | null | undefined} ctx
 * @param {{ automationRunner?: { runStepAsTool: Function } }} [deps]
 */
async function dispatchStepTool(stepMeta, args, ctx, deps = {}) {
    if (!stepMeta?.id) throw new Error('dispatchStepTool: missing Step id');
    const automationRunner = deps.automationRunner || require('../core/automationRunner');
    const { runNestedAutomationCall } = require('./automationCallDepth');
    const trace = callerTraceOf(ctx);
    return await runNestedAutomationCall(
        {
            automationId: stepMeta.id,
            callerAgentId: trace.callerAgentId || undefined,
            callerConversationId: trace.callerConversationId || undefined,
            callerRunId: trace.callerRunId || undefined,
        },
        () => automationRunner.runStepAsTool(stepMeta.id, args || {}, {
            userId: ctx?.userId || stepMeta.userId,
            ...runnerTraceOptions(trace, ctx),
        }),
    );
}

module.exports = { stepToTool, getStepToolsForUser, dispatchStepTool };

/**
 * @typedef {{ id: string, title?: string, description?: string, ownerId?: string,
 *   params?: Array<{ name?: string, type?: string, description?: string, required?: boolean }> }} StepRow
 */
