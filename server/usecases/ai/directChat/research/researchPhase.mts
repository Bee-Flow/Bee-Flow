/**
 * The research phase of an Investigate turn (routes/ai/directChat/streamTurn.js): after the turn's gates and chat
 * options, before its tool loop. It plans, runs the researchers (a few at once), lets the gap check add follow-ups,
 * and leaves the turn ready for the writer, which is the chat's own tool loop on the writer's model.
 *
 *   plan -> clarify: the questions card, nothing looked up
 *        -> answer:  the earlier notes (or the no-sources note), nothing looked up
 *        -> research: steps (round 1) -> gap check -> follow-ups (round 2) -> the RESULTS block for the writer
 *
 * A client stop rethrows as an AbortError (the turn's error handler is quiet on it, nothing is stored). The hard
 * stop after the time limit only ends the researchers still running: the writer still writes from what is there.
 * When no step brought back notes, the run fails: `swarm_completed failed`, a translated `research_failed` error,
 * and the response ends; nothing is stored.
 */

import { createRequire } from 'node:module';
import type { ResearchRun, ResearchTurn } from './researchRun.mts';
import { abortError, checkSoftStop, clientStopped } from './researchRun.mts';
import { RESEARCH_PHASES, completeRun, endPhase, setPlan, setReview, setSources, startPhase, stepFinished, type ResearchPhaseId } from './researchSnapshot.mts';
import { researchToolSet, type ResearchToolSet } from './researchTools.mts';
import { planResearch, type ChatForcedTool, type PlanStep, type ResearchPlan } from './researchPlan.mts';
import { runStep, type ResearchDeps as WorkerDeps, type StepResult } from './researchWorker.mts';
import { reviewResearch, type ReviewInput, type ReviewResult } from './researchReview.mts';
import { prepareAnswerMode, prepareClarify, prepareWriter, startWritePhase, useWriterModel } from './researchWriter.mts';
import { resolveRoleModel } from './researchModels.mts';
import { researchText } from './researchGate.mts';
import { sourceCounts } from './researchSources.mts';

export { openResearch } from './researchGate.mts';
export { finishResearch } from './researchWriter.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../../telemetry/log') as { info: (...a: unknown[]) => void };

export interface ResearchDeps extends WorkerDeps {
    /** A seam for tests: the planner's and the gap check's forced-tool call. */
    chatForcedTool?: ChatForcedTool;
}

type MapWithConcurrency = <T, R>(items: readonly T[], concurrency: number, fn: (item: T, index: number) => Promise<R>) => Promise<R[]>;

/** An Investigate turn: the person picked the `swarm` tier. */
export function isResearchTurn(turn: Pick<ResearchTurn, 'resolvedTier'>): boolean {
    return turn.resolvedTier === 'swarm';
}

const hasNotes = (results: readonly StepResult[]): boolean => results.some((r) => r.status === 'done' && r.findings.trim() !== '');

async function announce(turn: ResearchTurn, run: ResearchRun, tools: ResearchToolSet): Promise<void> {
    if (tools.available.length > 0) {
        const planner = await resolveRoleModel(turn, run, run.limits.tiers.planner);
        run.snapshot.models.planner = { tier: planner.tier, modelId: planner.modelId };
    }
    run.emit('swarm_started', {
        version: 2, runId: run.runId, startedAt: run.startedAt, phases: [...RESEARCH_PHASES], models: { ...run.snapshot.models },
    });
}

async function planPhase(turn: ResearchTurn, run: ResearchRun, tools: ResearchToolSet, deps: ResearchDeps): Promise<ResearchPlan> {
    startPhase(run, 'plan');
    const plan = await planResearch(turn, run, tools, { chatForcedTool: deps.chatForcedTool });
    setPlan(run, plan);
    endPhase(run, 'plan', 'done');
    return plan;
}

/** A step that did not start because the soft stop came first. */
function notStarted(run: ResearchRun, step: PlanStep): StepResult {
    const result: StepResult = { stepId: step.id, status: 'stopped', findings: '', error: 'stopped', toolCount: 0, durationMs: 0 };
    stepFinished(run, result);
    return result;
}

/** One round of steps: the plan they belong to, the steps and the tools of the run. */
interface Round { plan: ResearchPlan; steps: readonly PlanStep[]; tools: ResearchToolSet }

async function researchRound(turn: ResearchTurn, run: ResearchRun, round: Round, deps: ResearchDeps): Promise<StepResult[]> {
    const { plan, steps, tools } = round;
    const { mapWithConcurrency } = nodeRequire('../../../../utils/concurrencyUtil') as { mapWithConcurrency: MapWithConcurrency };
    const results = await mapWithConcurrency(steps, run.limits.parallel || steps.length, async (step) => {
        if (clientStopped(turn)) throw abortError();
        if (checkSoftStop(run) || run.signal.aborted) return notStarted(run, step);
        return runStep(turn, run, { plan, step, tools }, deps);
    });
    setSources(run, sourceCounts(run, turn.webSearches));
    return results;
}

async function reviewPhase(turn: ResearchTurn, run: ResearchRun, input: ReviewInput & { results: StepResult[] }, deps: ResearchDeps): Promise<{ results: StepResult[]; review: ReviewResult | null }> {
    const { plan, results, tools } = input;
    if (!run.limits.review || checkSoftStop(run) || run.signal.aborted) {
        endPhase(run, 'review', 'skipped');
        return { results, review: null };
    }
    startPhase(run, 'review');
    const review = await reviewResearch(turn, run, input, { chatForcedTool: deps.chatForcedTool });
    setReview(run, review);
    if (review.followUps.length === 0) {
        endPhase(run, 'review', 'done');
        return { results, review };
    }
    plan.steps.push(...review.followUps);
    setPlan(run, plan);
    const more = await researchRound(turn, run, { plan, steps: review.followUps, tools }, deps);
    endPhase(run, 'review', 'done');
    return { results: [...results, ...more], review };
}

/** No step brought back notes: the run fails and the response ends; nothing is stored. */
async function failRun(turn: ResearchTurn, run: ResearchRun, phase: ResearchPhaseId): Promise<'ended'> {
    endPhase(run, phase, 'failed');
    completeRun(run, 'failed', { error: 'no_findings' });
    const error = await researchText(turn.req, turn.userId, 'failed').catch(() => 'The investigation found nothing to answer with.');
    turn.send('error', { error, code: 'research_failed', errorType: 'transient' });
    try { if (!turn.res.writableEnded) turn.res.end(); } catch { /* already gone */ }
    return 'ended';
}

/** Nothing to look up (answer, clarify): the research and review phases are skipped, the writer answers. */
async function withoutResearch(turn: ResearchTurn, run: ResearchRun, plan: ResearchPlan): Promise<'continue'> {
    if (plan.mode === 'clarify') prepareClarify(turn, run, plan);
    endPhase(run, 'research', 'skipped');
    endPhase(run, 'review', 'skipped');
    const model = await useWriterModel(turn, run, plan);
    if (plan.mode !== 'clarify') prepareAnswerMode(turn, run, plan);
    startWritePhase(run, model);
    return 'continue';
}

/** What the plan, research and review phases came to; the host writes the answer from it. */
export type Investigation =
    /** Nothing to look up (answer, clarify, no sources): the research and review phases have not run. */
    | { kind: 'none'; plan: ResearchPlan }
    /** No step brought back notes; the research phase is still open (the host fails it). */
    | { kind: 'failed'; plan: ResearchPlan }
    | { kind: 'done'; plan: ResearchPlan; results: StepResult[]; review: ReviewResult | null };

/**
 * The core every host runs: announce, plan, the researchers (a few at once), the gap check and its follow-ups.
 * Direct chat runs it on its turn (runResearchPhase); an App Studio step on a headless turn with its own tools
 * (usecases/ai/appStudioInvestigate/appInvestigate.mts). A client stop rethrows as an AbortError.
 */
export async function investigate(turn: ResearchTurn, run: ResearchRun, tools: ResearchToolSet, deps: ResearchDeps): Promise<Investigation> {
    await announce(turn, run, tools);
    const plan = await planPhase(turn, run, tools, deps);
    if (plan.mode !== 'research') return { kind: 'none', plan };
    startPhase(run, 'research');
    const first = await researchRound(turn, run, { plan, steps: plan.steps, tools }, deps);
    if (!hasNotes(first)) return { kind: 'failed', plan };
    endPhase(run, 'research', 'done');
    const { results, review } = await reviewPhase(turn, run, { plan, results: first, tools }, deps);
    return { kind: 'done', plan, results, review };
}

async function runPhases(turn: ResearchTurn, run: ResearchRun, deps: ResearchDeps): Promise<'continue' | 'ended'> {
    const found = await investigate(turn, run, researchToolSet(turn), deps);
    if (found.kind === 'none') return withoutResearch(turn, run, found.plan);
    if (found.kind === 'failed') return failRun(turn, run, 'research');
    const { plan, results, review } = found;
    const model = await useWriterModel(turn, run, plan);
    prepareWriter(turn, run, plan, results, review);
    log.info(`[Research] ${results.filter((r) => r.status === 'done').length}/${results.length} steps with notes; writing the answer`);
    startWritePhase(run, model);
    return 'continue';
}

/** The research phase of the turn: 'continue' to the writer, or 'ended' when the run failed and the response ended. */
export async function runResearchPhase(turn: ResearchTurn, deps: ResearchDeps): Promise<'continue' | 'ended'> {
    const run = turn.research;
    if (!run) return 'continue';
    try {
        return await runPhases(turn, run, deps);
    } catch (e) {
        if (clientStopped(turn)) throw abortError();
        throw e;
    }
}
