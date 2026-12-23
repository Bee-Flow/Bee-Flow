// @typecheck
/**
 * The model call of an ai_step (split out of execAi.execAiStep): a single
 * chat call when the step has no tools, otherwise a short tool-calling loop
 * in which every call the model asks for is checked against the offered set,
 * synthesised on a dry run when it has a side effect, guarded on the way out
 * and on the way back, and logged as egress.
 */

const { zenvoicesAction } = require('../customIntegrations/mcpLibrary/zenvoices.mts');
const { isSideEffect } = require('../automationModel/sideEffectMap');
// synthesizeDryRunOutput comes through execIntegrationAction so the
// core -> automation edge to outputSchemas stays a single require.
const { synthesizeDryRunOutput } = require('./execIntegrationAction');
// Safety/monitoring backbone — PII + regex guardrails + egress logging, mirroring
// the agent/direct-chat pipeline so automations stop bypassing those controls.
const { toolIdentity } = require('./toolIdentity');
const safety = require('./safety');
const { runWithProbe, markLocal } = require('../http/outboundProbe');
const { isToolErrorResult } = require('./shared');
const { _flattenToolRoundTrips: flattenToolRoundTrips } = require('../agentRuntime/toolRound/toolContent');

// Tool-calling loop. When tools are off (the default) this collapses to
// a single chat call exactly as before. When tools are on, the model can
// chain a few calls — capped at 4 iterations so a misbehaving step can't
// burn the run budget.
const MAX_AI_STEP_TOOL_ITERATIONS = 4;

const pushToolMessage = (messages, tc, payload) => {
    messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(payload) });
    return payload;
};

/**
 * Did this tool call fail? The `{ error }` convention (isToolErrorResult), and
 * the plain "Search failed: …" text the other web-search providers still return.
 * @param {unknown} result
 */
function isFailedToolResult(result) {
    return isToolErrorResult(result) || (typeof result === 'string' && result.startsWith('Search failed: '));
}

/**
 * Record one answered tool call on the loop's tally: its name and, when it
 * failed, the error the model read (cut short: it goes into a step error).
 * @param {AiToolTally} tally
 * @param {string} name
 * @param {unknown} result
 */
function noteToolOutcome(tally, name, result) {
    if (!isFailedToolResult(result)) { tally.push({ name, error: null }); return; }
    const raw = typeof result === 'string' ? result : String(/** @type {{ error: unknown }} */ (result).error);
    tally.push({ name, error: raw.slice(0, 160) });
}

/** The assistant turn that asked for `response.toolCalls`, as the next request replays it. */
function assistantToolCallMessage(response) {
    return {
        role: 'assistant',
        content: response.content || null,
        tool_calls: response.toolCalls.map(tc => ({
            id: tc.id, type: 'function',
            function: {
                name: tc.function.name,
                arguments: typeof tc.function.arguments === 'string' ? tc.function.arguments : JSON.stringify(tc.function.arguments),
            },
            _thought_signature: tc._thought_signature || undefined,
            _raw_content_parts: tc._raw_content_parts || undefined,
        })),
    };
}

/**
 * Run one permitted, guarded tool call for real (inside the outbound probe)
 * and file its egress row. Returns the tool result, or `{ error }`.
 */
async function dispatchAiToolCall(tc, callArgs, toolAudit, env) {
    const { ctx, mode, policy, agentBinding, executeTool } = env;
    const aiToolT0 = Date.now();
    const who = toolIdentity(ctx);
    const ran = await runWithProbe(async () => {
        const { resolveIntegration } = require('../integrations/integrationToolMap');
        const meta = resolveIntegration(tc.function.name, callArgs, { nextcloudUrl: ctx.nextcloudUrl });
        if (meta && meta.isLocal) markLocal(meta.label || meta.integration);
        try {
            return {
                ok: true,
                value: await executeTool(tc.function.name, callArgs, {
                    userId: who.userId, session: who.session, orgId: who.orgId,
                    userGroupIds: who.userGroupIds,
                    // The person whose connections this run uses, so a nested
                    // automation call records the same starter (agentCallableTools).
                    connectionsCallerUserId: ctx.callerOnly ? ctx.callerOnly.userId : null,
                    // The automation this step belongs to — what lets a
                    // self-scoped tool (automation_*) act on its own automation
                    // and nothing else.
                    automationId: ctx.automationId || null,
                    userOrgIds: ctx.userOrgIds || [],
                    runScope: ctx.runId ? { runId: ctx.runId, rootRunId: ctx.rootRunId || ctx.runId } : null,
                    autoSend: mode === 'live',
                    ...(tc.function.name.startsWith('cint_') && { unattended: true }),
                    // Who starts an automation from here (handoff
                    // 5 caller trace). Its own key: `agentId`
                    // would switch on agent-scoped tools.
                    callerAgentId: agentBinding ? agentBinding.agentId : null,
                    // datatable_query: rows are read as the person this run
                    // acts for, under the step agent's table grants. Its own
                    // key for the same reason as callerAgentId.
                    askerUserId: who.userId,
                    tableGrantAgentId: agentBinding ? agentBinding.agentId : null,
                }),
            };
        } catch (err) {
            return { ok: false, error: err };
        }
    });
    if (!ran.result?.ok) {
        const err = ran.result?.error || new Error('tool dispatch failed');
        // Failed AI-step tool calls get an egress row with status.
        await safety.logEgress({
            toolName: tc.function.name, toolArgs: callArgs, error: err,
            probe: ran.probe, policy, auditBase: toolAudit, mode,
            durationMs: Date.now() - aiToolT0,
        });
        return { error: err.message };
    }
    const toolResult = ran.result.value;
    await safety.logEgress({
        toolName: tc.function.name, toolArgs: callArgs, result: toolResult,
        probe: ran.probe, policy, auditBase: toolAudit, mode,
        durationMs: Date.now() - aiToolT0,
    });
    return toolResult;
}

/**
 * Answer one tool call the model asked for: push the `tool` message the next
 * round reads, and return the result it holds. Never throws for a tool failure
 * (that is the model's to read); only a non-block guard failure on the result
 * propagates.
 * @returns {Promise<unknown>}
 */
async function handleAiToolCall(tc, env) {
    const { step, ctx, mode, auditBase, allowedToolNames, messages } = env;
    let args = {};
    try { args = typeof tc.function.arguments === 'string' ? JSON.parse(tc.function.arguments) : tc.function.arguments; }
    catch { args = {}; }
    if (!allowedToolNames.has(tc.function.name)) {
        return pushToolMessage(messages, tc, { error: `Tool "${tc.function.name}" is not in the permitted tool set for this step` });
    }
    // Dry-run parity with execIntegrationAction: an AI step's tool
    // loop must never fire a real side effect during a dry-run
    // (autoSend:false only softens email-style tools — a
    // youtrack_create_issue would really create the issue).
    // Reads still run for real.
    if (mode === 'dry_run' && isSideEffect(tc.function.name) && !env.zenvoicesReads.has(tc.function.name)) {
        return pushToolMessage(messages, tc, { ...synthesizeDryRunOutput(tc.function.name, args), _dryRunSynthesised: true });
    }
    /** @type {{ error: string; }} */
    let toolResult;
    try {
        // Guard the AI-chosen tool args + log the egress, just like a
        // first-class integration_action — ai_step tool calls must not be
        // unmonitored.
        const toolAudit = { ...auditBase, step_id: `${step.id}:${tc.function.name}` };
        const policy = await safety.resolveAutomationPolicy(ctx);
        const shieldGate = stepShieldGate(step, mode, policy, auditBase);
        const gIn = await safety.guardToolInput(args, policy, toolAudit, mode, ctx);
        const { resolveIntegration: _resolveInteg } = require('../integrations/integrationToolMap');
        const argMeta = _resolveInteg(tc.function.name, gIn.value, { nextcloudUrl: ctx.nextcloudUrl });
        const callArgs = safety.prepareForEgress(gIn.value, policy, ctx, {
            destination: argMeta && argMeta.isLocal ? 'internal' : 'external',
        });
        const refusal = await shieldGate.refuse(tc.function.name, callArgs);
        if (refusal) return pushToolMessage(messages, tc, { error: refusal.modelError });
        toolResult = await dispatchAiToolCall(tc, callArgs, toolAudit, { ...env, policy });
    } catch (e) {
        toolResult = { error: /** @type {Error} */ (e).message };
    }
    // Guard the RESULT before it goes back to the model. Only the
    // args were guarded before, so a tool that returned personal
    // data handed it straight to the LLM — the one thing the shield
    // exists to prevent. Chat has done this since toolResultRedact.
    const outputPolicy = await safety.resolveAutomationPolicy(ctx);
    const outputGate = stepShieldGate(step, mode, outputPolicy, auditBase);
    try {
        const gOut = await safety.guardToolOutput(toolResult, outputPolicy, { ...auditBase, step_id: `${step.id}:${tc.function.name}` }, mode, ctx);
        toolResult = gOut.result;
    } catch (e) {
        // A `block` action on a tool result must not silently pass
        // the raw payload to the model.
        if (e && e.guardrailBlocked) toolResult = { error: /** @type {Error} */ (e).message };
        else throw e;
    }
    messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        // What the model reads, with the categories this tool's
        // class forbids stripped out (BFSF-354).
        content: await outputGate.forModel(
            typeof toolResult === 'string' ? toolResult : JSON.stringify(toolResult).slice(0, 30_000),
            tc.function.name,
        ),
    });
    return toolResult;
}

/**
 * The privacy-shield gate for this step's tool loop. The Privacy Shield tool
 * block lists ("Outside tools" / "Own server") apply to what a tool would
 * receive and to what the model reads back, as in chat (BFSF-354).
 * policy.shield is null when the org keeps automations out of the shield, so
 * that switch holds here too. A guardrail event is filed like the
 * automation's own, per tool call.
 */
function stepShieldGate(step, mode, policy, auditBase) {
    return require('../privacy/toolPiiGate').toolLoopGate({
        shield: policy.shield, tag: 'AutomationRunner',
        audit: (fields, toolName) => require('../../stores/guardrailEventStore').logGuardrailEvent({
            ...auditBase, step_id: `${step.id}:${toolName}`, ...fields, is_dry_run: mode === 'dry_run',
        }),
    });
}

// What a step answers at when it names no temperature of its own (the spec
// default is aiStepReliability.AI_STEP_DEFAULT_TEMPERATURE; same number).
const DEFAULT_TEMPERATURE = 0.2;

// The last word of a tool loop that ran out of rounds: what the model reads
// before the one call that has to answer without tools.
const WRAP_UP_MESSAGE = 'You have used every tool call this step allows. Answer now, from the tool results above, in the requested format. Do not ask for more tools.';

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The one call after a tool loop that hit its cap: no tools, on the whole
 * conversation including every tool result. The tool round trips go as plain
 * text, because a request that carries tool calls but defines no tools is
 * refused by some providers (Anthropic). With `answerTool` (a declared
 * schema) it is the forced structured call the no-tools route makes, with
 * that route's fallbacks (native json_schema, forced tool, parse-after).
 * @param {AiStepChatCall} call
 * @param {(msgs: AiChatMessage[], options: Record<string, unknown>) => Promise<AiChatResponse>} send
 * @param {Record<string, unknown>} options
 * @returns {Promise<AiChatResponse & { structured?: Record<string, unknown>|null }>}
 */
async function finalAnswerWithoutTools(call, send, options) {
    const msgs = [...flattenToolRoundTrips(call.messages), { role: 'user', content: WRAP_UP_MESSAGE }];
    if (!call.answerTool) {
        const response = await send(msgs, options);
        call.accrueUsage(response);
        return response;
    }
    const llmClient = call.llmClient || require('../llm/llmClient');
    const r = await llmClient.chatForcedTool(call.modelId, msgs, call.answerTool, {
        ...options, rateLimit: { signal: call.ctx && call.ctx.cancelSignal },
    });
    call.accrueUsage(r);
    return {
        content: typeof r?.content === 'string' ? r.content : '',
        structured: isPlain(r?.structured) ? r.structured : null,
        stopReason: r?.stopReason || null,
    };
}

/**
 * Call the model for an ai_step. `call` carries
 * { adapter, cfg, modelId, messages, maxOutputTokens, stepReasoningEffort,
 *   temperature, tools, accrueUsage, step, ctx, mode, policy, auditBase,
 *   agentBinding, answerTool?, llmClient? }; `messages` grows in place with
 * the tool rounds. Every request goes through the provider limiter (queue +
 * Retry-After backoff, cancelled with the run).
 *
 * A loop that ends with the model still asking for tools (the iteration cap)
 * gets ONE more call without tools on everything gathered so far
 * (finalAnswerWithoutTools), so the step answers from its tool results
 * instead of ending on a tool request with no text.
 *
 * Returns `{ response, hitIterationCap, toolTally }`: `toolTally` is the
 * tally of every tool call answered (name, and the error when it failed);
 * `response.structured` is set when the final call was the forced one.
 * @param {AiStepChatCall} call
 */
async function runAiStepChat(call) {
    const { adapter, cfg, modelId, messages, maxOutputTokens, stepReasoningEffort, tools, accrueUsage, ctx } = call;
    const { limitedChat } = require('../llm/providerLimiter');
    const temperature = Number.isFinite(call.temperature) ? call.temperature : DEFAULT_TEMPERATURE;
    const effort = stepReasoningEffort !== undefined ? { reasoningEffort: stepReasoningEffort } : {};
    const plain = { maxTokens: maxOutputTokens, temperature, ...effort };
    const send = (msgs, options) => limitedChat({ adapter, cfg, modelId, messages: msgs, options, signal: ctx && ctx.cancelSignal });
    /** @type {AiToolTally} */
    const toolTally = [];
    if (!tools) {
        const response = await send(messages, plain);
        accrueUsage(response);
        return { response, hitIterationCap: false, toolTally };
    }
    const { executeTool } = require('../tools/toolDispatcher');
    // Names the model was actually offered this call. The model is
    // untrusted input: nothing stops a response from naming a tool
    // outside `tools` (hallucination, or a crafted prompt-injection
    // payload from step data). Dispatch must only ever run a tool the
    // catalog lookup above actually permitted for this user/org.
    const allowedToolNames = new Set(tools.map(t => t?.function?.name).filter(Boolean));
    const zenvoicesReads = new Set(tools.filter(t => zenvoicesAction(t) === 'lookup').map(t => t.function?.name));
    const env = { ...call, executeTool, allowedToolNames, zenvoicesReads };
    let response;
    for (let iter = 0; iter < MAX_AI_STEP_TOOL_ITERATIONS; iter++) {
        response = await send(messages, { ...plain, tools, toolChoice: 'auto' });
        accrueUsage(response);
        if (!response.toolCalls || response.toolCalls.length === 0) break;
        messages.push(assistantToolCallMessage(response));
        for (const tc of response.toolCalls) noteToolOutcome(toolTally, tc.function.name, await handleAiToolCall(tc, env));
    }
    // Exhausted the loop with the model still wanting to call tools.
    const hitIterationCap = !!(response && response.toolCalls && response.toolCalls.length);
    if (hitIterationCap) response = await finalAnswerWithoutTools(call, send, plain);
    return { response, hitIterationCap, toolTally };
}

module.exports = { runAiStepChat, MAX_AI_STEP_TOOL_ITERATIONS, dispatchAiToolCall, isFailedToolResult, WRAP_UP_MESSAGE };

/**
 * @typedef {{ id: string, function: { name: string, arguments: unknown }, _thought_signature?: unknown, _raw_content_parts?: unknown }} AiToolCallRequest
 * @typedef {{ content?: string|null, toolCalls?: AiToolCallRequest[], stop_reason?: string|null, stopReason?: string|null, usage?: unknown, structured?: Record<string, unknown>|null }} AiChatResponse
 * @typedef {Array<{ name: string, error: string|null }>} AiToolTally
 * @typedef {{ role: string, content?: unknown, tool_call_id?: string, tool_calls?: unknown[] }} AiChatMessage
 * @typedef {import('./safety').SafetyCtx & import('./toolIdentity').IdentityCtx & { userOrgIds?: string[], rootRunId?: string|null,
 *   cancelSignal?: AbortSignal|null }} AiStepRunCtx
 * @typedef {{ adapter: unknown, cfg: { apiKey?: string, url?: string }, modelId: string, messages: AiChatMessage[],
 *   maxOutputTokens: number|null, stepReasoningEffort?: string|null, temperature?: number,
 *   tools: import('./aiStepAgent').AgentTool[]|null, accrueUsage: (response: AiChatResponse) => void,
 *   step: { id?: string }, ctx: AiStepRunCtx, mode: string, policy: import('./safety').SafetyPolicy,
 *   auditBase: import('./safety').AuditBase, agentBinding?: { agentId?: string }|null,
 *   answerTool?: { type: string, function: { name: string, description?: string, parameters: object } }|null,
 *   llmClient?: { chatForcedTool: (modelId: string, messages: unknown[], toolDef: unknown, options?: any) => Promise<any> } }} AiStepChatCall
 * @typedef {AiStepChatCall & { executeTool: typeof import('../tools/toolDispatcher').executeTool,
 *   allowedToolNames: Set<string>, zenvoicesReads: Set<string | undefined> }} AiToolLoopEnv
 */
