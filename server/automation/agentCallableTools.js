// @typecheck
/**
 * Automations as agent tools — §28.
 *
 * When an automation declares trigger.kind === 'agent_call', it becomes
 * addressable as a function-calling tool, but ONLY by the agents it is bound
 * to (automation_agent_bindings, automation/agentBinding.js). No agent, no
 * access: direct chat without an agent, Cowork / AI tasks, voice without an
 * agent and the /mcp endpoint are offered none of them. The agent calls the
 * tool with structured arguments; this module renders the per-tool schema from
 * the automation's declared input shape and invokes the runner with those
 * arguments as the trigger payload.
 *
 * Public API:
 *   - getAgentCallableTools({ agentId }) → tool[] bound to that agent, suitable
 *     for dropping into the agent runtime's tool list.
 *   - dispatchAgentCallableTool(toolMeta, args, ctx) → re-checks the binding
 *     and invokes the automation synchronously, returning a status-aware answer
 *     (done / failed with the reason and a next step / waiting: agentCallResult.mts).
 *
 * The run executes as the automation's OWNER, whoever asked: the binding is the
 * agent's right to call it, so the asker needs no run rights of their own. On
 * the caller's own connections (runPolicy.connections 'caller') it runs as the
 * asker, who may start it when they may use the agent (agentCallCaller.mts).
 * The asker and the agent are recorded on the run (startedByUserId, callerAgentId).
 *
 * The tool catalog (server/automation/toolRegistry.js) doesn't list
 * these — they're per-agent and per-automation, so they're discovered
 * dynamically at agent-runtime construction time. Phase 2 work moves
 * them into the unified catalog (§15).
 */

const automationStore = require('../stores/automationStore');
// Handoff 5: an agent sees, and runs, the LIVE definition of an automation.
const { automationForRun } = require('../core/automationRunner/definitionForRun');
const { resolveRunPolicy } = require('../core/automationRunner/runPolicy');
const { makeAutomationAccess } = require('./access');
const log = require('../telemetry/log');
// The tool name is declared by the builder too, so the rule lives in one place.
const { sanitizeToolName, MAX_TOOL_DESCRIPTION_LEN } = require('./agentCallContract');
const { agentCallResultOf, failedResult } = require('./agentCallResult.mts');
const { admitCaller, pendingConfirmation, defaultDescribeNotice } = require('./agentCallCaller.mts');
const { callerTraceOf, runnerTraceOptions } = require('./callerTrace');
const { stepToTool, getStepToolsForUser, dispatchStepTool } = require('./stepChatTools');

/**
 * Convert an automation into the OpenAI/Anthropic-shaped function
 * schema the agent runtime expects.
 */
function automationToTool(automation, { agentId = null } = {}) {
    if (!automation || !automation.definition) return null;
    const trigger = automation.definition.trigger;
    if (!trigger || trigger.kind !== 'agent_call') return null;

    const toolName = sanitizeToolName(trigger.toolName || `automation_${automation.id}`);
    // Cut to the cap the builder enforces on what it writes: the canvas textarea
    // allows more, and validation only warns about it.
    const description = String(trigger.description
        || automation.description
        || `Run the "${automation.title || 'Untitled automation'}" automation.`).slice(0, MAX_TOOL_DESCRIPTION_LEN);
    const parameters = normalizeParameters(trigger.parametersSchema);

    return {
        type: 'function',
        function: {
            name: toolName,
            description,
            parameters,
        },
        // Non-standard metadata used by the dispatcher to route the call
        // back to the right automation. Not sent to the LLM.
        __automation: {
            id: automation.id,
            userId: automation.userId,
            organizationId: automation.organizationId || null,
            // The agent this tool was offered to; dispatch reads the caller's
            // agent from its own context and re-checks the binding, never this.
            ...(agentId ? { agentId } : {}),
        },
    };
}

/**
 * The agent-callable automations bound to one agent, shaped as function tools
 * ready to register with it. Active automations whose LIVE definition is an
 * agent trigger, whose binding exists and whose owner may still use the agent;
 * anything else is simply not offered. Without an agent there is nothing to
 * offer, and a lookup that fails offers nothing (fail closed).
 *
 * Offering is advisory: dispatchAgentCallableTool decides again at call time.
 * `forDispatch` is the lookup that call makes to find which automation a tool
 * NAME means: it keeps paused automations and ones whose owner can no longer
 * use the agent, so dispatchAgentCallableTool can refuse them with a sentence
 * instead of the model hearing "unknown tool".
 *
 * `deps` is the test seam: { automationStore, agentBinding }.
 *
 * @param {{ agentId?: string|null, forDispatch?: boolean }} p
 */
async function getAgentCallableTools({ agentId = null, forDispatch = false } = {}, deps = {}) {
    if (!agentId) return [];
    const store = deps.automationStore || automationStore;
    const binding = deps.agentBinding || require('./agentBinding');
    let bound;
    try { bound = await store.listAutomationsBoundToAgent(agentId); }
    catch (e) {
        log.warn(`[agentCallableTools] bindings of agent ${agentId} unreadable — offering none: ${/** @type {Error} */ (e).message}`);
        return [];
    }
    const tools = [];
    const ownerVerdict = new Map();
    for (const a of bound) {
        if (!forDispatch && !a?.isActive) continue;
        const tool = automationToTool(automationForRun(a, { mode: 'live' }), { agentId });
        if (!tool) continue;
        if (!forDispatch) {
            if (!ownerVerdict.has(a.userId)) {
                ownerVerdict.set(a.userId, await binding.ownerMayUseAgent(a.userId, agentId, { deps }));
            }
            if (!ownerVerdict.get(a.userId)) continue;
        }
        tools.push(tool);
    }
    return tools;
}

/**
 * A call the binding does not allow. Carries a `code` so the tool result reads
 * `{ error, code }` (toolErrorFor) and names no agent or automation.
 */
class AgentCallRefusedError extends Error {
    /**
     * @param {string} message
     * @param {string} [code]
     */
    constructor(message, code = 'agent_not_allowed') {
        super(message);
        this.name = 'AgentCallRefusedError';
        this.code = code;
    }
}

/**
 * Invoke an agent-callable automation. The runner runs synchronously
 * (no scheduler hop) and the agent gets the status-aware answer of
 * agentCallResult.mts: the final step's output on success, the reason and a
 * next step on a failure (a refusal before step 1 included), or what it waits on.
 *
 * AUTHORITATIVE and independent of what was offered: every call re-reads the
 * automation and checks, now, that its LIVE definition is an agent trigger, that
 * it is active, that the calling agent is bound to it and that the owner may
 * still use that agent, then reads the agent's own curation (granted in
 * config.tools.automations, and 'ask' only through a surface with a confirm
 * layer: ctx.confirmLayer). The agent is the one in the server-built ctx
 * (callerAgentId, else agentId), never anything the model sent in `args`. A
 * refusal throws AgentCallRefusedError and is logged (ids only).
 *
 * `ctx` carries the caller: the agent, the asker (askerUserId, else userId), the
 * conversation and the run scope (see callerTraceOf). The run is started as the
 * automation's owner whoever asked.
 *
 * Refuses with `automation_call_depth_exceeded` when agents are already
 * MAX_AUTOMATION_CALL_DEPTH automation starts deep (automationCallDepth.js).
 *
 * `deps` is the test seam: { automationStore, automationRunner, agentBinding }.
 */
async function dispatchAgentCallableTool(toolMeta, args, ctx, deps = {}) {
    if (!toolMeta?.id) throw new Error('dispatchAgentCallableTool: missing automation id');
    const store = deps.automationStore || automationStore;
    const trace = callerTraceOf(ctx);
    /**
     * @param {string} reason
     * @param {string} message
     * @param {string} [code]
     */
    const refuse = (reason, message, code) => {
        log.info(`[agentCallableTools] refused automation=${toolMeta.id} agent=${trace.callerAgentId || 'none'} reason=${reason}`);
        return new AgentCallRefusedError(message, code);
    };

    const automation = automationForRun(await store.getAutomation(toolMeta.id), { mode: 'live' });
    if (!automation) throw refuse('automation_missing', 'This automation no longer exists.');
    const trigger = automation.definition && automation.definition.trigger;
    if (!trigger || trigger.kind !== 'agent_call') {
        throw refuse('not_agent_call', 'This automation is no longer an agent tool.');
    }
    if (!automation.isActive) {
        throw refuse('inactive', 'Automation is not active — activate it first or use the manual run endpoint.', 'automation_inactive');
    }
    const binding = deps.agentBinding || require('./agentBinding');
    const verdict = await binding.agentMayCall({ automation, agentId: trace.callerAgentId, deps: { ...deps, store } });
    if (!verdict.ok) {
        throw refuse(verdict.reason, 'This agent is not allowed to call this automation.');
    }
    // The agent's own curation on top of the binding (granted? asks first?), decided
    // again here: voice and the non-streaming chat dispatch any name the model emits.
    const grant = await binding.agentGrantVerdict({
        automation, agentId: trace.callerAgentId, confirmed: !!(ctx && ctx.confirmLayer === true),
        guest: require('../core/agentRuntime/guestAsker').isGuestCaller(ctx), deps: { ...deps, store },
    });
    if (!grant.ok) {
        throw grant.reason === 'needs_confirmation'
            ? refuse(grant.reason, 'This automation needs the user\'s approval first, and this chat cannot ask for it.', 'confirmation_required')
            : refuse(grant.reason, 'This agent is not allowed to call this automation.');
    }

    // On its caller's own connections the run acts for the person who asked:
    // they must exist and may start it (a share, or the right to use the
    // agent), and must have confirmed whose account it uses (agentCallCaller.mts).
    if (resolveRunPolicy(automation.definition).connections === 'caller') {
        const asker = runnerTraceOptions(trace, ctx).startedByUserId || null;
        const access = deps.automationAccess || makeAutomationAccess({ store });
        const verdict = await admitCaller({ automation, asker, agentId: trace.callerAgentId }, {
            canStart: (a, who) => access.canAccessAutomation(a, who, 'start'), // a view share does not start runs
            mayUseAgent: (who, agentId) => binding.ownerMayUseAgent(who, agentId, { deps }),
        });
        if (verdict.ok === false) throw refuse(verdict.reason, verdict.message, verdict.code);
        const pending = await pendingConfirmation({ automation, asker: /** @type {string} */ (asker), agentId: trace.callerAgentId, store },
            deps.describeNotice || defaultDescribeNotice());
        if (pending) return pending;
    }

    // Lazy-require the runner so this module stays loadable from any
    // path (the runner pulls in db connections that would otherwise
    // bind at module-load time).
    const automationRunner = deps.automationRunner || require('../core/automationRunner');
    const { runNestedAutomationCall } = require('./automationCallDepth');
    const result = await runNestedAutomationCall(
        { automationId: automation.id, ...trace },
        () => automationRunner.executeAutomation(automation, {
            triggerKind: 'agent_call',
            triggerPayload: args || {},
            mode: 'live',
            ...runnerTraceOptions(trace, ctx),
        }),
    );
    return agentCallResultOf(result);
}

/**
 * The dispatcher's entry: find the automation a tool NAME means among the
 * calling agent's bound automations and start it. `{ handled: false }` when
 * there is no calling agent or no such tool (the dispatcher tries its next
 * matcher); otherwise `{ handled: true, result }`, where a refused start is a
 * `failed` answer (agentCallResult.mts) that still carries `error` and `code`.
 */
async function dispatchAgentCallableByName(toolName, toolArgs, ctx, deps = {}) {
    const agentId = callerTraceOf(ctx).callerAgentId;
    if (!agentId) return { handled: false };
    let match = null;
    try {
        const tools = await getAgentCallableTools({ agentId, forDispatch: true }, deps);
        match = tools.find((t) => t?.function?.name === toolName) || null;
    } catch (e) {
        log.warn('[agentCallableTools] agent-callable automation lookup failed:', /** @type {Error} */ (e).message);
    }
    if (!match) return { handled: false };
    try {
        return { handled: true, result: await dispatchAgentCallableTool(match.__automation, toolArgs, ctx, deps) };
    } catch (e) {
        log.warn(`[agentCallableTools] automation ${match.__automation?.id} not started: ${/** @type {Error} */ (e).message}`);
        const err = require('./automationCallDepth').toolErrorFor(e);
        return { handled: true, result: failedResult(err.error, err.code || null) };
    }
}

function normalizeParameters(schema) {
    // Builder gives us a JSON-schema-like object. Default to "any object"
    // when the automation author hasn't declared one yet — the agent will
    // still be able to call with arbitrary keys, validated downstream.
    if (schema && typeof schema === 'object' && schema.type === 'object') return schema;
    return {
        type: 'object',
        properties: {},
        additionalProperties: true,
    };
}

module.exports = {
    automationToTool,
    getAgentCallableTools,
    dispatchAgentCallableTool,
    dispatchAgentCallableByName,
    AgentCallRefusedError,
    stepToTool,
    getStepToolsForUser,
    dispatchStepTool,
    callerTraceOf,
    runnerTraceOptions,
};

/**
 * @typedef ToolDeps  the test seam
 * @property {typeof import('../stores/automationStore')} [automationStore]
 * @property {typeof import('./agentBinding')} [agentBinding]
 * @property {ReturnType<typeof import('./access').makeAutomationAccess>} [automationAccess]
 * @property {typeof import('../core/automationRunner')} [automationRunner]
 * @property {ReturnType<typeof import('./agentCallCaller.mts').defaultDescribeNotice>} [describeNotice]
 */

/**
 * @typedef CallCtx  the dispatch context the caller builds (see callerTraceOf)
 * @property {string | null} [callerAgentId]
 * @property {string | null} [agentId]
 * @property {string | null} [callerConversationId]
 * @property {string | null} [conversationId]
 * @property {{ runId?: string, rootRunId?: string } | null} [runScope]
 * @property {string} [askerUserId]
 * @property {string} [userId]
 * @property {string} [connectionsCallerUserId]
 * @property {boolean} [confirmLayer]
 */

/**
 * @typedef ToolMeta  the routing metadata of an automation tool (`__automation`)
 * @property {string} id
 * @property {string} [userId]
 * @property {string | null} [organizationId]
 * @property {string} [agentId]
 */

