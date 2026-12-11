/**
 * Investigate in an App Studio AI step: an ai_generate step whose modelTier is `swarm` runs the research engine of
 * direct chat (usecases/ai/directChat/research) instead of one model call. boot/lateBoundPorts.js registers
 * runAppInvestigation on the step's port (appStudio/actionExecutor/investigatePort.mts).
 *
 *   gate      only for an owner whose organisation has the `swarm` feature (the beta and licence switch chat uses)
 *             and whose groups allow the `swarm` tier, within the organisation's `swarm` subscription limit, with a
 *             model on that tier; otherwise the step FAILS with the reason (never a quiet plain call). Not on a
 *             public page (no person to bill the minutes to) and not for ai_extract (it fills fields, it does not
 *             write an answer).
 *   limits    those of the owner's organisation (researchOrgLimits.mts): the RESEARCH_* values, or lower.
 *   slot      at most concurrentPerApp runs per app on this replica, a count of its own (never the
 *             owner's chat slots); a full app fails the step at once with `research_busy`, retryable.
 *   run       the step's material is read for the Investigate tier's model, then plan, researchers on the step's
 *             own tools, gap check (researchPhase.mts investigate), never a clarifying question; then the answer is
 *             written by the step's own answer path on the writer's model, with the notes and the source list on
 *             the system text, so the result has the step's shape (text and citations, or the structured fields),
 *             with `sources` beside the text.
 *   models    per role as in chat (researchModels.mts): the owner's tier map, the owner's group permissions, the
 *             same ladder; the Investigate tier's model is the fallback and the routing boundary.
 *   job       the run is a job (investigateJobs.mts) cut at the run's limit: its maxMinutes, the hard-stop
 *             grace, the writer's calls and a margin for reading the material. The browser's /step (ctx.investigate
 *             'defer') gets the job id at once and polls; every other caller awaits it.
 */

import { createRequire } from 'node:module';
import type { InvestigateRequest, StepModel, StepResult, InvestigateIo, GenerateInput } from '../../../appStudio/actionExecutor/investigatePort.mts';
import { investigateMode } from '../../../appStudio/actionExecutor/investigatePort.mts';
import type { ResearchLimits } from '../directChat/research/researchLimits.mts';
import { researchLimitsFor } from '../directChat/research/researchOrgLimits.mts';
import { acquireAppResearchSlot, researchText } from '../directChat/research/researchGate.mts';
import { createResearchRun, clientStopped, abortError, type ResearchRun, type ResearchTurn } from '../directChat/research/researchRun.mts';
import { investigate, type Investigation } from '../directChat/research/researchPhase.mts';
import { toolSetOf } from '../directChat/research/researchTools.mts';
import { resolveRoleModel } from '../directChat/research/researchModels.mts';
import { finishResearch, startWritePhase, writerTierFor, writerVars } from '../directChat/research/researchWriter.mts';
import { TASK_NOTHING_LOOKED_UP, taskWriterBlock } from '../directChat/research/researchPrompts.mts';
import { endPhase, completeRun } from '../directChat/research/researchSnapshot.mts';
import { defaultHostDeps, headlessTurn, researchDeps, runHost, stepModelOf, stepToolDefs, type HostApp, type HostDeps, type SwarmModel } from './appInvestigateHost.mts';
import { startJob, type JobTimers } from './investigateJobs.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../telemetry/log') as { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };

type Obj = Record<string, unknown>;
type Provider = { config: unknown; adapter: unknown; apiKey: unknown; apiUrl: string };

/** Time to read the step's material (documents, knowledge bases, rows) before the run's own clock starts. */
export const MATERIAL_MARGIN_MS = 120_000;

export interface AppInvestigateDeps extends HostDeps {
    hasBeta: (userId: string) => Promise<boolean>;
    tierRefusal: (a: { tier: string; userId: string }) => Promise<unknown>;
    subscriptionRefusal: (orgId: string | null, userId: string) => Promise<string | null>;
    tierMap: (app: HostApp) => Promise<Record<string, unknown>>;
    provider: (modelId: string) => Promise<Provider>;
    tierOptions: (tierKey: string, settings: unknown, modelId: string) => Record<string, unknown>;
    /** A sentence of the chat_research namespace in this person's language. */
    text: (userId: string, key: string) => Promise<string>;
    describeError: (e: unknown, step: Obj) => StepResult;
    /** The limits of the owner's organisation (researchOrgLimits.mts researchLimitsFor). */
    limits: (orgId: string | null) => ResearchLimits | Promise<ResearchLimits>;
    timers?: JobTimers;
}

export function defaultDeps(): AppInvestigateDeps {
    const { userHasBetaFeature } = nodeRequire('../../../core/entitlements/betaFeatures') as { userHasBetaFeature: (u: string, f: string, s: unknown) => Promise<boolean> };
    const { turnTierRefusal } = nodeRequire('../../../core/llm/resolveTurnModel') as { turnTierRefusal: AppInvestigateDeps['tierRefusal'] };
    const { checkSubscriptionLimits } = nodeRequire('../../../core/entitlements/limits') as { checkSubscriptionLimits: (o: string | null, t: string, u: string) => Promise<string | null> };
    const { getUserTierMap } = nodeRequire('../../../core/llm/modelResolver') as { getUserTierMap: (a: { userOrgId: string | null; userId: string }) => Promise<Record<string, unknown> | null> };
    const { resolveModelProvider } = nodeRequire('../directChat/stageModelSwap') as { resolveModelProvider: (id: string) => Promise<Provider> };
    const { tierChatOptions } = nodeRequire('../directChat/chatOptions') as { tierChatOptions: AppInvestigateDeps['tierOptions'] };
    const { describeStepError } = nodeRequire('../../../appStudio/actionExecutor/stepErrors.mts') as { describeStepError: AppInvestigateDeps['describeError'] };
    return {
        ...defaultHostDeps(),
        hasBeta: (userId) => userHasBetaFeature(userId, 'swarm', null),
        tierRefusal: turnTierRefusal,
        subscriptionRefusal: (orgId, userId) => checkSubscriptionLimits(orgId, 'swarm', userId),
        tierMap: async (app) => (await getUserTierMap({ userOrgId: app.organizationId || null, userId: app.userId })) || {},
        provider: resolveModelProvider,
        tierOptions: (key, settings, modelId) => tierChatOptions(key, settings, modelId) as unknown as Record<string, unknown>,
        text: (userId, key) => researchText(null, userId, key),
        describeError: describeStepError,
        limits: researchLimitsFor,
    };
}

function failure(error: string, code: string, retryable = false): StepResult {
    return { ok: false, error, code, retryable };
}

/** The person who reads the step's error: the viewer whose click ran it, else the owner. */
function readerOf(request: InvestigateRequest): string {
    const viewer = request.ctx.viewerId;
    return typeof viewer === 'string' && viewer ? viewer : request.app.userId;
}

async function said(deps: AppInvestigateDeps, request: InvestigateRequest, key: string, fallback: string): Promise<string> {
    try {
        return await deps.text(readerOf(request), key);
    } catch {
        return fallback;
    }
}

/** The refusal of a step that may not investigate, or null. Checked in this order, before anything is read. */
async function gateRefusal(request: InvestigateRequest, deps: AppInvestigateDeps): Promise<StepResult | null> {
    const { app } = request;
    if (!request.io) return failure(await said(deps, request, 'app_extract', 'Investigate only works in an AI generate step.'), 'research_extract');
    if (investigateMode(request.ctx) === 'refuse') return failure(await said(deps, request, 'app_public', 'Investigate does not run on a public page.'), 'research_public');
    if (!(await deps.hasBeta(app.userId).catch(() => false))) {
        return failure(await said(deps, request, 'app_not_enabled', 'Investigate is not switched on for the owner of this app.'), 'research_not_enabled');
    }
    if (await deps.tierRefusal({ tier: 'swarm', userId: app.userId })) {
        return failure(await said(deps, request, 'app_tier_not_allowed', 'The owner of this app may not use Investigate.'), 'research_tier_not_allowed');
    }
    const limit = await deps.subscriptionRefusal(app.organizationId || null, app.userId);
    if (limit) return failure(limit, 'research_limit');
    return null;
}

function tierModelId(tiers: Record<string, unknown>, key: string): string {
    const entry = tiers[key] as { modelId?: unknown } | undefined;
    return typeof entry?.modelId === 'string' ? entry.modelId : '';
}

/** The Investigate tier's model for the owner, or null when none is set up or its provider cannot be reached. */
async function swarmModel(app: HostApp, deps: AppInvestigateDeps): Promise<SwarmModel | null> {
    const tiers = await deps.tierMap(app);
    const modelId = tierModelId(tiers, 'swarm');
    if (!modelId) return null;
    try {
        const provider = await deps.provider(modelId);
        return { modelId, ...provider, tiers, chatOptions: deps.tierOptions('swarm', tiers.swarm, modelId) };
    } catch (e) {
        log.warn(`[AppInvestigate] app ${app.id}: no provider for the Investigate tier model: ${(e as Error).message}`);
        return null;
    }
}

/** The job's limit: the run's clock, its hard-stop grace, a writer call and its one retry, and reading the material. 0 = none. */
export function jobLimitMs(limits: Pick<ResearchLimits, 'maxMinutes' | 'hardStopGraceMs' | 'callTimeoutMs'>): number {
    if (limits.maxMinutes <= 0 || limits.callTimeoutMs <= 0) return 0;
    return limits.maxMinutes * 60_000 + limits.hardStopGraceMs + 2 * limits.callTimeoutMs + MATERIAL_MARGIN_MS;
}

function textOf(result: StepResult): string {
    const r = result.result as { text?: unknown } | null | undefined;
    return typeof r?.text === 'string' ? r.text : '';
}

/** The sources as the step result carries them: number, site, title and address of each. */
function resultSources(sources: ReadonlyArray<{ n: number; site: string; title: string; url: string }>): Obj[] {
    return sources.map((s) => ({ n: s.n, site: s.site, title: s.title, url: s.url }));
}

interface Written { systemAppend: string; sources: Obj[] }

/** What the writer gets on top of the step's system text: the notes and sources, or why nothing was looked up. */
function writerBrief(turn: ResearchTurn, run: ResearchRun, found: Investigation): Written {
    if (found.kind === 'done') {
        const vars = writerVars(turn, run, found.plan, found.results, found.review);
        return { systemAppend: taskWriterBlock(vars), sources: resultSources(vars.sources) };
    }
    return { systemAppend: TASK_NOTHING_LOOKED_UP(found.plan.reason === 'no_sources'), sources: [] };
}

interface RunParts { request: InvestigateRequest & { io: InvestigateIo }; swarm: SwarmModel; limits: ResearchLimits; deps: AppInvestigateDeps }

/** The run on prepared material: plan, research, review, then the answer on the writer's model. */
async function runOn(parts: RunParts, input: GenerateInput, abort: AbortController): Promise<StepResult> {
    const { request, swarm, limits, deps } = parts;
    const app = request.app as HostApp;
    const turn = headlessTurn(app, request.io.prompt, input, swarm, abort);
    let runId = '';
    const host = runHost(app, input, limits, () => runId, deps);
    // Never a clarifying question: nobody is there to answer it.
    const run = createResearchRun(turn, { ...limits, clarify: false }, () => {}, Date.now(), host);
    runId = run.runId;
    turn.research = run;
    try {
        const found = await investigate(turn, run, toolSetOf(stepToolDefs(input.tools), input.hasFiles), researchDeps(input.tools, deps));
        if (found.kind === 'failed') {
            endPhase(run, 'research', 'failed');
            completeRun(run, 'failed', { error: 'no_findings' });
            return failure(await said(deps, request, 'app_failed', 'The investigation found nothing to answer with.'), 'research_failed', true);
        }
        if (clientStopped(turn)) throw abortError();
        if (found.kind === 'none') {
            endPhase(run, 'research', 'skipped');
            endPhase(run, 'review', 'skipped');
        }
        const writer = await resolveRoleModel(turn, run, writerTierFor(found.plan, limits.tiers));
        run.writer = { tier: writer.tier, modelId: writer.modelId };
        run.snapshot.models.writer = { tier: writer.tier, modelId: writer.modelId };
        startWritePhase(run, writer);
        const { systemAppend, sources } = writerBrief(turn, run, found);
        // The writer's calls end with the job, not with the run's hard stop (that one only cuts the researchers).
        const model: StepModel = stepModelOf(writer, { callTimeoutMs: limits.callTimeoutMs, signal: abort.signal, run });
        const result = await request.io.answer(input, model, { systemAppend, tools: [], resultExtra: { sources }, notes: [] });
        turn.fullContent = textOf(result);
        finishResearch(turn);
        const steps = found.kind === 'done' ? found.results.filter((r) => r.status === 'done').length : 0;
        log.info(`[AppInvestigate] app ${app.id}: ${run.usage.calls} research calls, ${steps} steps with notes, written on ${writer.tier}`);
        return result;
    } finally {
        run.release();
    }
}

/** The whole job: the material for the Investigate tier's model, then the run; the app's slot is released at the end. */
async function work(parts: RunParts, signal: AbortSignal, release: () => void): Promise<StepResult> {
    const abort = new AbortController();
    const onAbort = (): void => abort.abort(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    try {
        const { swarm, limits } = parts;
        const own = stepModelOf({ tier: 'swarm', modelId: swarm.modelId, adapter: swarm.adapter, config: swarm.config, apiKey: swarm.apiKey, apiUrl: swarm.apiUrl, options: null },
            { callTimeoutMs: limits.callTimeoutMs, signal: abort.signal, run: null });
        const input = await parts.request.io.prepare(own);
        if (abort.signal.aborted) throw abortError();
        return await runOn(parts, input, abort);
    } finally {
        signal.removeEventListener('abort', onAbort);
        release();
    }
}

/**
 * An ai_generate step in Investigate mode: the refusal, the job to follow (`pending`, ctx.investigate 'defer') or,
 * for every other caller, the step result once the job is done.
 */
export async function runAppInvestigation(request: InvestigateRequest, deps: AppInvestigateDeps = defaultDeps()): Promise<StepResult> {
    const refusal = await gateRefusal(request, deps);
    if (refusal) return refusal;
    const app = request.app as HostApp;
    const swarm = await swarmModel(app, deps);
    if (!swarm) return failure(await said(deps, request, 'app_no_model', 'No model is set up for Investigate in this workspace.'), 'research_no_model');
    const limits = await deps.limits(app.organizationId || null);
    const release = acquireAppResearchSlot(app.id, limits.concurrentPerApp);
    if (!release) return failure(await said(deps, request, 'app_busy', 'This app is already investigating. Try again shortly.'), 'research_busy', true);

    const parts: RunParts = { request: request as RunParts['request'], swarm, limits, deps };
    const followed = investigateMode(request.ctx) === 'defer';
    const job = startJob({
        appId: app.id,
        // The action the browser polls under (the clicked one, the route's :actionId), else the step's own.
        actionId: String(request.ctx.jobActionId ?? request.ctx.actionId ?? ''),
        viewerId: typeof request.ctx.viewerId === 'string' ? request.ctx.viewerId : null,
        limitMs: jobLimitMs(limits),
        followed,
        work: (signal) => work(parts, signal, release),
        cutShort: async (why) => (why === 'limit'
            ? failure(await said(deps, request, 'app_too_long', 'The investigation took too long and was stopped.'), 'research_timeout', true)
            : failure(await said(deps, request, 'app_abandoned', 'The investigation was stopped because the app was closed.'), 'research_abandoned', true)),
        failed: (e) => deps.describeError(e, request.step),
    }, deps.timers);
    if (!followed) return job.done;
    // waitMs: how long the job may take, for the browser's own deadline (its clock need not match this one).
    const waitMs = job.deadlineAt === null ? null : job.deadlineAt - job.startedAt;
    return { ok: true, pending: { kind: 'investigate', jobId: job.id, deadlineAt: job.deadlineAt, waitMs } };
}
