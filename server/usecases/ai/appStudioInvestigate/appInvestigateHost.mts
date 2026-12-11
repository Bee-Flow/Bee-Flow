/**
 * The App Studio host of the Investigate engine (usecases/ai/directChat/research): what a step lends a run in place
 * of a chat turn (appInvestigate.mts runs it).
 *
 *   - headlessTurn: the fields of a chat turn the engine reads, for the app's OWNER (the person every app AI call
 *     acts for): the owner's tier map, the Investigate tier's model as the turn's own model (the routing boundary and
 *     the last rung of every role's ladder), the step's material as the one user message and its system text as the
 *     volatile block. No stream: progress events go nowhere, nobody is asked anything.
 *   - runHost: each model call through the app's per-call guard (aiCallGuard.mts, with the run's own ceiling
 *     RESEARCH_CALL_TIMEOUT_MS: a deep-thinking writer needs longer than one step's call) and logged on the app's
 *     ledger like every other app AI call (aiRuntimeUsage.js), with the tier its model came from and the run id.
 *   - toolDeps: the researchers call the step's own closed-over tools (lookup_table, the data sets, web search when
 *     the app's switch allows it), only the ones offered to their step; nothing else exists for them.
 *   - writerModel: the writer's role model as the step's answer path takes it (aiRuntime.js).
 */

import { createRequire } from 'node:module';
import type { ResearchRun, ResearchRunHost, ResearchTurn, ToolDef } from '../directChat/research/researchRun.mts';
import type { ResearchLimits } from '../directChat/research/researchLimits.mts';
import type { RoleModel, RoleModelDeps } from '../directChat/research/researchModels.mts';
import type { ResearchDeps } from '../directChat/research/researchPhase.mts';
import type { ToolCall, ToolContext, ToolMessage } from '../directChat/research/researchWorker.mts';
import type { ChatForcedTool } from '../directChat/research/researchPlan.mts';
import type { GenerateInput, StepModel, StepTool } from '../../../appStudio/actionExecutor/investigatePort.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

/** The app as the engine's host sees it: its owner pays and decides. */
export interface HostApp { id: string; userId: string; organizationId?: string | null; name?: string }

/** The Investigate tier's model, resolved for the owner. */
export interface SwarmModel {
    modelId: string; adapter: unknown; config: unknown; apiKey: unknown; apiUrl: string;
    tiers: Record<string, unknown>;
    chatOptions: Record<string, unknown>;
}

/** What the host calls instead of the real ledger and guard (tests). */
export interface HostDeps {
    logUsage: (app: HostApp, model: { modelId: string; tierName: string; usageExtra: Obj }, usage: unknown, startedAt: number, source: string) => void;
    guard: <T>(call: (signal: AbortSignal | undefined) => Promise<T>, info: { kind: string; model: string }, deps: { timeoutMs: number }) => Promise<T>;
    modelDeps?: RoleModelDeps;
    chatForcedTool?: ChatForcedTool;
}

export function defaultHostDeps(): HostDeps {
    const usage = nodeRequire('../../../appStudio/aiRuntimeUsage') as { logUsage: HostDeps['logUsage'] };
    const guard = nodeRequire('../../../appStudio/aiCallGuard.mts') as { guardedAiCall: HostDeps['guard'] };
    return { logUsage: usage.logUsage, guard: guard.guardedAiCall };
}

const noop = (): void => {};

/** The fields of a chat turn the engine reads, for the app's owner; `abort` is the job's (appInvestigate.mts). */
export function headlessTurn(app: HostApp, prompt: string, input: GenerateInput, swarm: SwarmModel, abort: AbortController): ResearchTurn {
    return {
        req: null,
        res: { end: noop, writableEnded: true },
        send: noop,
        clientAbort: abort,
        clientGone: false,
        userId: app.userId,
        message: prompt,
        convId: null,
        piiTokenMap: null,
        orgShield: null,
        userOrgId: app.organizationId || null,
        userOrgForTiers: app.organizationId || null,
        resolvedTier: 'swarm',
        modelId: swarm.modelId,
        adapter: swarm.adapter,
        config: swarm.config,
        apiKey: swarm.apiKey,
        apiUrl: swarm.apiUrl,
        tiers: swarm.tiers,
        timezone: null,
        directChatTools: [],
        messages: [{ role: 'user', content: input.user }],
        volatileMessage: { content: input.system },
        chatOptions: { ...swarm.chatOptions },
        askForm: null,
        askFormUi: false,
        // The step's documents are in the user message: a researcher on the `files` source gets it.
        attachments: input.hasFiles ? [{ name: 'step material' }] : [],
        webSearches: [],
        fullContent: '',
        research: null,
    };
}

/** What the researchers should know of the step's tools: the lines that describe them to the step's own model. */
function researcherBrief(input: GenerateInput): string {
    const lines = input.toolLines.trim();
    if (!lines) return '';
    return `About the tools of this app (use only what fits your step):\n${lines}`;
}

/** The host of a run: guard and ledger per model call, the brief for the researchers. `runId` reads the run's id once it exists. */
export function runHost(app: HostApp, input: GenerateInput, limits: Pick<ResearchLimits, 'callTimeoutMs'>, runId: () => string, deps: HostDeps): ResearchRunHost {
    return {
        modelDeps: deps.modelDeps,
        researcherBrief: researcherBrief(input),
        logCall: (call) => {
            const usageExtra = { model_tier: call.tier, swarm_run_id: runId(), stop_reason: call.stopReason ?? null };
            deps.logUsage(app, { modelId: call.modelId, tierName: call.tier, usageExtra }, call.usage, call.startedAt, 'studio_app_ai');
        },
        guardCall: (modelId, call) => deps.guard(call, { kind: 'investigate', model: modelId }, { timeoutMs: limits.callTimeoutMs }),
    };
}

/** The tool definitions the researchers may call: every tool of the step (all of them read). */
export function stepToolDefs(tools: readonly StepTool[]): ToolDef[] {
    return tools.map((t) => t.def as ToolDef).filter((d) => Boolean(d?.function?.name));
}

function parseArgs(call: ToolCall): Obj {
    try {
        const v: unknown = JSON.parse(call.function?.arguments || '{}');
        return v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {};
    } catch {
        return {};
    }
}

function offered(ctx: ToolContext): Set<string> {
    const get = ctx.getOfferedToolNames;
    return typeof get === 'function' ? (get as () => Set<string>)() : new Set();
}

/** One researcher's tool call on the step's own tools; only the tools offered to its step run. */
export function stepToolExecutor(tools: readonly StepTool[]): NonNullable<ResearchDeps['execute']> {
    const byName = new Map<string, StepTool>();
    for (const t of tools) {
        const name = (t.def as ToolDef)?.function?.name;
        if (typeof name === 'string' && name) byName.set(name, t);
    }
    return async (call: ToolCall, ctx: ToolContext): Promise<ToolMessage> => {
        const name = String(call.function?.name || '');
        const tool = byName.get(name);
        if (!tool || !offered(ctx).has(name)) {
            return { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: `The tool ${name || '(none)'} is not available for this step.` }) };
        }
        try {
            const out = await tool.execute(parseArgs(call));
            return { role: 'tool', tool_call_id: call.id, content: typeof out === 'string' ? out : JSON.stringify(out ?? null) };
        } catch (e) {
            return { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: (e as Error)?.message || 'The tool failed.' }) };
        }
    };
}

/** The deps of the plan, research and review phases on the step's own tools. */
export function researchDeps(tools: readonly StepTool[], deps: Pick<HostDeps, 'chatForcedTool'>): ResearchDeps {
    return {
        makeToolContext: () => ({}),
        execute: stepToolExecutor(tools),
        getUserAuth: async () => null,
        chatForcedTool: deps.chatForcedTool,
    };
}

function readsImages(model: Pick<RoleModel, 'adapter' | 'modelId'>): boolean {
    const adapter = model.adapter as { supportsVision?: (id: string) => boolean } | null | undefined;
    try {
        return adapter?.supportsVision?.(model.modelId) === true;
    } catch {
        return false;
    }
}

/** A role model (the Investigate tier's own, or the writer's) as the step's answer path takes it. */
export function stepModelOf(model: RoleModel, extra: { callTimeoutMs: number; signal: AbortSignal; run: Pick<ResearchRun, 'runId'> | null }): StepModel {
    const o = model.options;
    return {
        modelId: model.modelId,
        tierName: model.tier,
        supportsVision: readsImages(model),
        // Documents reach the researchers as text: a native document block is for one provider, the run spans several.
        supportsNativeDocuments: false,
        options: o ? { maxTokens: o.maxTokens, temperature: o.temperature, reasoningEffort: o.reasoningEffort, reasoningSummary: o.reasoningSummary } : {},
        callTimeoutMs: extra.callTimeoutMs,
        signal: extra.signal,
        ...(extra.run ? { usageExtra: { model_tier: model.tier, swarm_run_id: extra.run.runId } } : {}),
    };
}
