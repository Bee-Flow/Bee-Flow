/**
 * One researcher of an Investigate run: a non-streaming tool loop on its step's model (lookup or analysis tier) over
 * the read-only tools of its step's sources, ending in notes (FINDINGS / GAPS / CONFLICTS) for the writer.
 *
 * Every tool call goes through direct chat's own executor (usecases/ai/directChat/toolExec.js
 * executeDirectChatToolCall) with a tool context from the turn's factory, so the gates are the chat's own: the
 * Privacy Shield placeholders are restored in the arguments, the Web Search Guard and the tool block lists run, and
 * only the tools offered to this step are dispatched. The researcher's context drops the chat's tool events (the
 * person sees the activity list instead), keeps its own tool history, and changes nothing of the turn's round state.
 *
 * Per round: stop when the run's signal aborted (the person stopped: rethrow; the hard stop: the step is `stopped`),
 * no new round after the soft stop or the round cap but one closing round without tools, calls beyond the per-round
 * cap get a refusal, results are shortened. An empty answer gets one more closing round, then the step fails.
 */

import { createRequire } from 'node:module';
import type { ResearchRun, ResearchTurn, ToolDef, TurnMessage } from './researchRun.mts';
import { abortError, checkSoftStop, clientStopped, runCall } from './researchRun.mts';
import type { PlanStep, ResearchPlan } from './researchPlan.mts';
import { todayOf, tokenised } from './researchPlan.mts';
import { CALL_CAP_REFUSAL, WORK_NOW, WORK_NOW_WITH_FILES, closingNote, followUpNote, researcherPrompt, type ClosingWhy } from './researchPrompts.mts';
import { activityOf, toolName, toolsForStep, type ResearchToolSet } from './researchTools.mts';
import { cardUrls, collectUrls, normaliseUrl, readPagesCard, sourceCounts } from './researchSources.mts';
import { setSources, stepActivity, stepFinished, stepStarted, type ResearchStepError } from './researchSnapshot.mts';
import { resolveRoleModel, type RoleModel } from './researchModels.mts';
import { logResearchCall } from './researchUsage.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../../telemetry/log') as { warn: (...a: unknown[]) => void };

export interface ToolCall { id?: string; type?: string; function?: { name?: string; arguments?: string } }
export interface ToolMessage { role: 'tool'; tool_call_id?: string; content?: unknown; _toolResult?: unknown; _toolName?: string }
export type ToolContext = Record<string, unknown> & { onWebResults?: unknown; send?: (event: string, data: unknown) => unknown };

export interface ResearchDeps {
    /** The chat's tool context factory (routes/ai/directChat/toolContext.js); `userAuth` is what getUserAuth read. */
    makeToolContext: (o: { userAuth: never; streamed: boolean }) => ToolContext;
    /** Seams for tests; the defaults are the chat's own. */
    execute?: (call: ToolCall, ctx: ToolContext) => Promise<ToolMessage>;
    getUserAuth?: (req: unknown) => Promise<unknown>;
}

export interface StepResult {
    stepId: string; status: 'done' | 'failed' | 'stopped'; findings: string;
    error: ResearchStepError | null; toolCount: number; durationMs: number;
}

interface ModelResult { content?: string | null; toolCalls?: ToolCall[] | null; usage?: unknown; stopReason?: string | null; stop_reason?: string | null }
interface ChatAdapter { chat: (key: unknown, url: string, model: string, messages: unknown[], opts: Record<string, unknown>) => Promise<ModelResult> }

const SHORTENED = '\n[shortened]';
const DROPPED_EVENTS = new Set(['tool_start', 'tool_end', 'content', 'content_replace', 'thinking', 'thinking_start', 'thinking_stop']);

/** A tool result cut to `max` characters, with a line that says so. */
export function truncateToolResult(content: string, max: number): string {
    if (max <= 0 || typeof content !== 'string' || content.length <= max) return content;
    return content.slice(0, max) + SHORTENED;
}

/** Notes cut to `max` characters at a line boundary. */
export function trimFindings(text: string, max: number): string {
    const t = String(text || '').trim();
    if (max <= 0 || t.length <= max) return t;
    const room = Math.max(0, max - SHORTENED.length);
    const cut = t.lastIndexOf('\n', room);
    return (cut > 0 ? t.slice(0, cut) : t.slice(0, room)).trimEnd() + SHORTENED;
}

function hasFiles(turn: ResearchTurn): boolean {
    const a = turn.persistedAttachments ?? turn.attachments;
    return Array.isArray(a) && a.length > 0;
}

function newestUserContent(turn: ResearchTurn): unknown {
    for (let i = turn.messages.length - 1; i >= 0; i--) if (turn.messages[i].role === 'user') return turn.messages[i].content;
    return '';
}

function firstUserMessage(turn: ResearchTurn, step: PlanStep): TurnMessage {
    if (!(step.sources.includes('files') && hasFiles(turn))) return { role: 'user', content: WORK_NOW };
    const content = newestUserContent(turn);
    if (Array.isArray(content)) return { role: 'user', content: [...content, { type: 'text', text: WORK_NOW_WITH_FILES }] };
    return { role: 'user', content: `${typeof content === 'string' ? content : ''}\n\n${WORK_NOW_WITH_FILES}` };
}

export function workerMessages(turn: ResearchTurn, run: ResearchRun, plan: ResearchPlan, step: PlanStep): TurnMessage[] {
    const roundOne = plan.steps.filter((s) => s.round === 1).map((s) => s.question);
    const system = researcherPrompt({
        today: todayOf(turn).today, language: plan.language, title: plan.title, question: step.question,
        lookFor: step.lookFor, context: plan.context || '(none)', followUp: step.round === 2 ? followUpNote(roundOne) : '',
        maxRounds: run.limits.workerRounds, maxCalls: run.limits.callsPerRound,
    });
    const brief = run.host?.researcherBrief;
    return [{ role: 'system', content: brief ? `${system}\n\n${brief}` : system }, firstUserMessage(turn, step)];
}

const noop = () => {};
const asyncNoop = async () => {};

/** The chat's tool context for one researcher: the chat's events dropped, its own history, nothing of the turn's round state changed. */
export function workerToolContext(deps: ResearchDeps, userAuth: unknown, run: ResearchRun, step: PlanStep, offered: readonly string[]): ToolContext {
    const base = deps.makeToolContext({ userAuth: userAuth as never, streamed: false });
    const baseSend = typeof base.send === 'function' ? base.send : null;
    return {
        ...base,
        send: (event: string, data: unknown) => (DROPPED_EVENTS.has(event) || !baseSend ? undefined : baseSend(event, data)),
        collectedToolHistory: [],
        getOfferedToolNames: () => new Set(offered),
        setActivatedSessionSkillIds: noop, setRoundsInCurrentStep: noop, markWebpagePlanProposed: noop,
        onImageGenerated: noop, applyLoadTools: noop, swapModelForActiveStage: asyncNoop, onSkillsActivated: asyncNoop,
        onViewImage: null,
    };
}

function defaultExecute(): NonNullable<ResearchDeps['execute']> {
    const { executeDirectChatToolCall } = nodeRequire('../toolExec') as { executeDirectChatToolCall: NonNullable<ResearchDeps['execute']> };
    return executeDirectChatToolCall;
}

function parseArgs(call: ToolCall): Record<string, unknown> {
    try {
        const v = JSON.parse(call.function?.arguments || '{}');
        return v && typeof v === 'object' ? v as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

function failedResult(message: ToolMessage): boolean {
    const r = message._toolResult as { error?: unknown } | null | undefined;
    if (r && typeof r === 'object' && r.error) return true;
    if (typeof message.content !== 'string') return false;
    return message.content.startsWith('{"error"');
}

/** What a step read and found, for the sources and the read-pages card. */
interface StepReads { pages: string[]; toolCount: number }

/** One researcher at work: what its rounds share. */
interface StepWork {
    turn: ResearchTurn; run: ResearchRun; step: PlanStep; model: RoleModel;
    messages: TurnMessage[]; rounds: number; reads: StepReads; startedAt: number;
    offered: ToolDef[]; opts: Record<string, unknown>; ctx: ToolContext; execute: NonNullable<ResearchDeps['execute']>;
}

/** What runWorkerTools needs of a researcher. */
export type ToolWork = Pick<StepWork, 'turn' | 'run' | 'step' | 'ctx' | 'execute' | 'reads'>;

function recordReads(w: ToolWork, name: string, args: Record<string, unknown>, message: ToolMessage): void {
    const { run, turn, reads } = w;
    const text = typeof message.content === 'string' ? message.content : '';
    for (const url of collectUrls(text)) {
        const n = normaliseUrl(url);
        if (n) run.seenUrls.add(n);
    }
    if (failedResult(message)) return;
    if (name === 'read_url' && typeof args.url === 'string' && normaliseUrl(args.url)) {
        run.readUrls.add(args.url);
        run.seenUrls.add(normaliseUrl(args.url) as string);
        reads.pages.push(args.url);
    }
    if (name === 'read_file' || name === 'read_attachment') run.readFiles.add(activityOf(name, args).label || name);
    setSources(run, sourceCounts(run, turn.webSearches));
}

async function runOneTool(w: ToolWork, call: ToolCall): Promise<TurnMessage> {
    const { run, step } = w;
    const name = String(call.function?.name || '');
    const args = parseArgs(call);
    const callId = call.id || `${step.id}-${w.reads.toolCount + 1}`;
    const { kind, label } = activityOf(name, args);
    stepActivity(run, step.id, { callId, kind, toolName: name, label, status: 'start', at: Date.now() });
    w.reads.toolCount++;
    let message: ToolMessage;
    try {
        message = await w.execute(call, w.ctx);
    } catch (e) {
        message = { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ error: (e as Error).message }) };
    }
    stepActivity(run, step.id, { callId, kind, toolName: name, label, status: failedResult(message) ? 'error' : 'done', at: Date.now() });
    recordReads(w, name, args, message);
    const content = typeof message.content === 'string' ? truncateToolResult(message.content, run.limits.toolResultChars) : message.content;
    return { role: 'tool', tool_call_id: message.tool_call_id ?? call.id, content };
}

/** One round's tool calls, one after another; the calls beyond the per-round cap are refused. */
export async function runWorkerTools(w: ToolWork, calls: ToolCall[]): Promise<TurnMessage[]> {
    const out: TurnMessage[] = [];
    const cap = w.run.limits.callsPerRound;
    for (let i = 0; i < calls.length; i++) {
        if (w.run.signal.aborted) break;
        if (cap > 0 && i >= cap) {
            out.push({ role: 'tool', tool_call_id: calls[i].id, content: CALL_CAP_REFUSAL(cap) });
            continue;
        }
        out.push(await runOneTool(w, calls[i]));
    }
    return out;
}

/** The output cap of a researcher call: the tier's (else the turn's), held to RESEARCH_WORKER_OUTPUT_TOKENS. */
function outputCap(turn: ResearchTurn, run: ResearchRun, model: RoleModel): number {
    const tierMax = model.options?.maxTokens ?? (Number(turn.chatOptions?.maxTokens) || 0);
    const wanted = run.limits.workerOutputTokens || tierMax;
    return tierMax > 0 ? Math.min(tierMax, wanted) : wanted;
}

/** The reasoning and sampling settings of the step model's tier, over the turn's. */
function tierFields(model: RoleModel, base: Record<string, unknown>): Record<string, unknown> {
    const o = model.options;
    return {
        temperature: o?.temperature ?? base.temperature,
        reasoningEffort: o?.reasoningEffort ?? base.reasoningEffort,
        reasoningSummary: o?.reasoningSummary ?? base.reasoningSummary,
        budgetTokens: o?.budgetTokens,
    };
}

/** The options of a researcher call: the turn's, with the step model's tier settings and a capped output. */
export function workerOptions(turn: ResearchTurn, run: ResearchRun, model: RoleModel, step: PlanStep, tools: ToolDef[]): Record<string, unknown> {
    const { previousResponseId: _p, signal: _s, ...base } = turn.chatOptions || {};
    const has = tools.length > 0;
    return {
        ...base, ...tierFields(model, base),
        signal: run.signal, maxTokens: outputCap(turn, run, model),
        tools: has ? tools : undefined,
        toolChoice: has ? 'auto' : undefined,
        promptCacheKey: `research-${run.runId}-${step.id}`,
    };
}

async function callModel(w: StepWork, opts: Record<string, unknown>): Promise<ModelResult> {
    const { withBusyRetry } = nodeRequire('../busyRetry.mts') as { withBusyRetry: <T>(a: () => Promise<T>, d: Record<string, unknown>) => Promise<T> };
    const { rateLimitInfo } = nodeRequire('../../../../core/llm/providerLimiter') as { rateLimitInfo: (e: unknown) => unknown };
    const { turn, run, model, step } = w;
    const adapter = model.adapter as ChatAdapter;
    const startedAt = Date.now();
    const messages = tokenised(turn, w.messages);
    const result = await runCall(run, model.modelId, (signal) => withBusyRetry(() => adapter.chat(model.apiKey, model.apiUrl, model.modelId, messages, signal === opts.signal ? opts : { ...opts, signal }), {
        busyInfo: rateLimitInfo, streamed: () => false, gone: () => signal.aborted,
    }));
    await logResearchCall(turn, run, {
        role: 'researcher', stepId: step.id, modelId: model.modelId, tier: model.tier, usage: result?.usage,
        stopReason: result?.stopReason ?? result?.stop_reason ?? null, startedAt,
    });
    return result || {};
}

function attachReplay(message: TurnMessage, result: ModelResult): TurnMessage {
    const { attachReasoningReplay } = nodeRequire('../../../../core/providers/reasoningReplay.mts') as { attachReasoningReplay: <T extends object>(m: T, s: unknown) => T };
    return attachReasoningReplay(message, result);
}

/** The closing rounds: no tools to call, write the notes; one more when the notes came back empty. */
async function closingRounds(w: StepWork, why: ClosingWhy): Promise<string> {
    const { closingOptions } = nodeRequire('../closingRound.mts') as { closingOptions: (o: Record<string, unknown>, t: readonly unknown[]) => Record<string, unknown> };
    const closing = closingOptions(w.opts, w.offered);
    w.messages.push({ role: 'user', content: closingNote(why) });
    for (const reason of why === 'empty' ? ['empty' as const] : [why, 'empty' as const]) {
        if (w.run.signal.aborted) return '';
        // The second try says why again in place of the first note: no empty answer is replayed.
        w.messages[w.messages.length - 1] = { role: 'user', content: closingNote(reason) };
        const result = await callModel(w, closing);
        const text = String(result.content || '').trim();
        if (text) return text;
    }
    return '';
}

/** The tool rounds; the notes, or the reason a closing round is due. */
async function toolRounds(w: StepWork): Promise<{ notes: string } | { closing: ClosingWhy }> {
    const { run } = w;
    for (;;) {
        if (run.signal.aborted) return { notes: '' };
        const soft = checkSoftStop(run);
        if (soft) return { closing: soft };
        if (run.limits.workerRounds > 0 && w.rounds >= run.limits.workerRounds) return { closing: 'rounds' };
        const result = await callModel(w, w.opts);
        w.rounds++;
        const calls = Array.isArray(result.toolCalls) ? result.toolCalls : [];
        if (calls.length === 0) {
            const text = String(result.content || '').trim();
            return text ? { notes: text } : { closing: 'empty' };
        }
        w.messages.push(attachReplay({ role: 'assistant', content: result.content || null, tool_calls: calls }, result));
        w.messages.push(...await runWorkerTools(w, calls));
    }
}

function reportProviderProblem(w: StepWork, err: unknown): void {
    const { turn, run, model } = w;
    if (run.providerProblemRaised) return;
    run.providerProblemRaised = true;
    try {
        const orgHealth = nodeRequire('../../../../services/orgHealth') as { problem: (k: string, o: Record<string, unknown>) => void };
        const config = model.config as { providerName?: string; providerType?: string } | null;
        orgHealth.problem('chat.provider_error', {
            orgId: turn.userOrgForTiers || null, source: 'research', req: turn.req,
            meta: { modelId: model.modelId, provider: config?.providerName || config?.providerType || null, error: err instanceof Error ? err : new Error(String(err)) },
        });
    } catch { /* reporting never fails the step */ }
}

/**
 * The card of the pages this step read that no results card holds yet: every page the writer may cite is a chip.
 * Its title is the step's question as the person wrote it (placeholders restored), like a search card's query.
 */
function handReadPages(w: StepWork): void {
    try {
        const card = readPagesCard(w.run.restore(w.step.question), w.reads.pages, new Date(), cardUrls(w.turn.webSearches));
        if (!card || typeof w.ctx.onWebResults !== 'function') return;
        const { handCard } = nodeRequire('../../../../core/webSearch/searchCard.mts') as { handCard: (r: unknown, c: unknown) => void };
        handCard(w.ctx.onWebResults, card);
    } catch (e) {
        log.warn('[Research] read-pages card not added:', (e as Error).message);
    }
}

function userAuthOf(turn: ResearchTurn, run: ResearchRun, deps: ResearchDeps): Promise<unknown> {
    if (!run.userAuth) {
        const get = deps.getUserAuth ?? (nodeRequire('../../../../utils/routeHelpers') as { getUserAuth: (r: unknown) => Promise<unknown> }).getUserAuth;
        run.userAuth = get(turn.req).catch(() => null);
    }
    return run.userAuth;
}

function outcome(w: StepWork, status: StepResult['status'], findings: string, error: ResearchStepError | null): StepResult {
    return { stepId: w.step.id, status, findings, error, toolCount: w.reads.toolCount, durationMs: Math.max(0, Date.now() - w.startedAt) };
}

async function researchStep(w: StepWork): Promise<StepResult> {
    const { run } = w;
    try {
        const r = await toolRounds(w);
        const notes = 'notes' in r ? r.notes : await closingRounds(w, r.closing);
        handReadPages(w);
        if (run.signal.aborted && !notes) return outcome(w, 'stopped', '', 'stopped');
        if (!notes) return outcome(w, 'failed', '', 'empty');
        return outcome(w, 'done', trimFindings(notes, run.limits.findingsChars), null);
    } catch (e) {
        handReadPages(w);
        if (run.signal.aborted) return outcome(w, 'stopped', '', 'stopped');
        log.warn(`[Research] step ${w.step.id} failed:`, (e as Error).message);
        reportProviderProblem(w, e);
        return outcome(w, 'failed', '', 'model_error');
    }
}

/** A step and what it runs within: the plan it belongs to and the tools of the run. */
export interface StepJob { plan: ResearchPlan; step: PlanStep; tools: ResearchToolSet }

/** One step, from start to notes; a client stop rethrows as an AbortError. */
export async function runStep(turn: ResearchTurn, run: ResearchRun, job: StepJob, deps: ResearchDeps): Promise<StepResult> {
    const { plan, step, tools } = job;
    if (clientStopped(turn)) throw abortError();
    const model = await resolveRoleModel(turn, run, step.depth === 'analysis' ? run.limits.tiers.analysis : run.limits.tiers.lookup);
    const startedAt = Date.now();
    stepStarted(run, step, { tier: model.tier, modelId: model.modelId }, startedAt);
    let result: StepResult;
    try {
        const offered = toolsForStep(tools, step.sources);
        result = await researchStep({
            turn, run, step, model, startedAt, offered, rounds: 0, reads: { pages: [], toolCount: 0 },
            messages: workerMessages(turn, run, plan, step),
            opts: workerOptions(turn, run, model, step, offered),
            ctx: workerToolContext(deps, await userAuthOf(turn, run, deps), run, step, offered.map(toolName)),
            execute: deps.execute ?? defaultExecute(),
        });
    } catch (e) {
        // The set-up failed: this step fails, its siblings go on.
        log.warn(`[Research] step ${step.id} could not start:`, (e as Error).message);
        result = { stepId: step.id, status: 'failed', findings: '', error: 'model_error', toolCount: 0, durationMs: Math.max(0, Date.now() - startedAt) };
    }
    if (clientStopped(turn)) throw abortError();
    stepFinished(run, result);
    return result;
}
