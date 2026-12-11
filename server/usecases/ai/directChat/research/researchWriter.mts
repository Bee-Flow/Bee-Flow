/**
 * The last part of an Investigate run: the answer is written by the chat's own tool loop (streaming, display
 * segments, continuation, show_* and document tools), on the writer's model. This file prepares that loop and closes
 * the run after it:
 *
 *   - useWriterModel: the writer's tier per mode and plan complexity (researchLimits.mts tiers), resolved down the
 *     ladder of researchModels.mts and loaded on the turn the way a Flow stage swap loads one (stageModelSwap.js).
 *   - prepareWriter: the RESULTS block on the volatile block, before the loop's guard captures it; no internet tools
 *     and no questions card for the writer: what was found is in the notes.
 *   - prepareAnswerMode / prepareClarify: nothing was looked up; a note instead of results, or the questions first.
 *   - finishResearch: the citation check of the answer, the write phase done, the run done.
 */

import { createRequire } from 'node:module';
import type { ResearchRun, ResearchTurn, ToolDef } from './researchRun.mts';
import type { ResearchPlan } from './researchPlan.mts';
import type { ReviewResult } from './researchReview.mts';
import type { StepResult } from './researchWorker.mts';
import { ANSWER_NOTE, NO_SOURCES_NOTE, clarifyNote, writerBlock, type ClarifyForm, type WriterVars } from './researchPrompts.mts';
import { resolveRoleModel, type RoleModel } from './researchModels.mts';
import { previousNotes, todayOf } from './researchPlan.mts';
import { completeRun, endPhase, setSources, startPhase } from './researchSnapshot.mts';
import { cardUrls, citationCheck, normaliseUrl, sourceCounts, sourceList } from './researchSources.mts';
import { toolName } from './researchTools.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../../telemetry/log') as { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void };

const ASK_USER = 'ask_user';

/** The writer's tier key: light when nothing was looked up, the complex tier for a complex plan. */
export function writerTierFor(plan: Pick<ResearchPlan, 'mode' | 'complexity'>, tiers: ResearchRun['limits']['tiers']): string {
    if (plan.mode !== 'research') return tiers.writerLight;
    return plan.complexity === 'complex' ? tiers.writerComplex : tiers.writer;
}

function loadModelOnTurn(turn: ResearchTurn, model: RoleModel): void {
    const { loadModelOnTurn: load } = nodeRequire('../stageModelSwap') as { loadModelOnTurn: (t: unknown, m: unknown) => void };
    load(turn, model);
}

type TurnTierChatOptions = (turn: unknown, tierKey: string, modelId: string) => NonNullable<RoleModel['options']>;

/**
 * The writer's options, as a normal chat on its tier sends them (the composer's effort and the webpage builder's
 * output floor included), on top of the turn's (signal, cache key, org).
 */
function writerChatOptions(turn: ResearchTurn, model: RoleModel): Record<string, unknown> {
    if (!model.options) return turn.chatOptions;
    const { turnTierChatOptions } = nodeRequire('../chatOptions') as { turnTierChatOptions: TurnTierChatOptions };
    const o = turnTierChatOptions(turn, model.tier, model.modelId);
    return {
        ...turn.chatOptions,
        maxTokens: o.maxTokens, temperature: o.temperature, reasoningEffort: o.reasoningEffort,
        reasoningSummary: o.reasoningSummary, budgetTokens: o.budgetTokens,
    };
}

/**
 * Put the writer's model on the turn. A different model has no chained response to continue from, so the chain is
 * dropped. Sends model_selected again (the Investigate tier, the model that writes) when the model changed.
 */
export async function useWriterModel(turn: ResearchTurn & { lastResponseId?: unknown }, run: ResearchRun, plan: Pick<ResearchPlan, 'mode' | 'complexity'>): Promise<RoleModel> {
    const model = await resolveRoleModel(turn, run, writerTierFor(plan, run.limits.tiers));
    const changed = model.modelId !== turn.modelId;
    if (changed) {
        loadModelOnTurn(turn, model);
        turn.lastResponseId = null;
        log.info(`[Research] the answer is written on the ${model.tier} tier (${model.modelId})`);
    }
    turn.chatOptions = writerChatOptions(turn, model);
    if (changed) turn.chatOptions.previousResponseId = undefined;
    run.writer = { tier: model.tier, modelId: model.modelId };
    run.snapshot.models.writer = { tier: model.tier, modelId: model.modelId };
    if (changed) turn.send('model_selected', { tier: turn.resolvedTier, modelId: model.modelId, fromAuto: false });
    return model;
}

function appendVolatile(turn: ResearchTurn, text: string): void {
    const v = turn.volatileMessage;
    if (v && typeof v.content === 'string') v.content += `\n\n${text}`;
    else turn.messages.push({ role: 'system', content: text });
}

function withoutInternetTools(tools: ToolDef[]): ToolDef[] {
    const internet = nodeRequire('../../../../core/tools/internetTools.mts') as { withoutInternetTools: (t: ToolDef[]) => ToolDef[] };
    return internet.withoutInternetTools(tools);
}

/** What the writer gets: the plan's notes per step, the conflicts and the source list (the sources counted first). */
export function writerVars(turn: ResearchTurn, run: ResearchRun, plan: ResearchPlan, results: readonly StepResult[], review: ReviewResult | null): WriterVars {
    const byId = new Map(results.map((r) => [r.stepId, r]));
    setSources(run, sourceCounts(run, turn.webSearches));
    return {
        today: todayOf(turn).today, title: plan.title, limitsHit: run.snapshot.limitsHit,
        steps: plan.steps.map((s) => {
            const r = byId.get(s.id);
            return { question: s.question, findings: r?.findings ?? '', done: r?.status === 'done' && Boolean(r.findings) };
        }),
        conflicts: review?.conflicts ?? [],
        sources: sourceList(run, turn.webSearches),
    };
}

/** The notes, conflicts and sources for the writer, on the volatile block; the writer gets no internet tools. */
export function prepareWriter(turn: ResearchTurn, run: ResearchRun, plan: ResearchPlan, results: readonly StepResult[], review: ReviewResult | null): void {
    appendVolatile(turn, writerBlock(writerVars(turn, run, plan, results, review)));
    turn.directChatTools = withoutInternetTools(turn.directChatTools).filter((t) => toolName(t) !== ASK_USER);
}

/** Nothing to look up: the earlier notes (or the no-sources note) go to the writer instead of results. */
export function prepareAnswerMode(turn: ResearchTurn, run: ResearchRun, plan: Pick<ResearchPlan, 'reason'>): void {
    appendVolatile(turn, plan.reason === 'no_sources' ? NO_SOURCES_NOTE : ANSWER_NOTE(previousNotes(turn, run.limits.previousNotesChars)));
}

/** Questions first: the form is the turn's questions card (shown now with the card UI, else written as text). */
export function prepareClarify(turn: ResearchTurn, _run: ResearchRun, plan: Pick<ResearchPlan, 'clarify'>): void {
    const form = plan.clarify as ClarifyForm;
    turn.askForm = form;
    if (turn.askFormUi) turn.send('ask_form', { form });
    turn.directChatTools = [];
    appendVolatile(turn, clarifyNote(form, turn.askFormUi === true));
}

/** Every page the run saw, normalised: what the researchers read and every result card. */
function seenPages(turn: ResearchTurn, run: ResearchRun): Set<string> {
    const seen = cardUrls(turn.webSearches);
    for (const url of [...run.seenUrls, ...run.readUrls]) {
        const n = normaliseUrl(url);
        if (n) seen.add(n);
    }
    return seen;
}

/** After the writer: check the answer's links against what the run saw, close the write phase and the run. */
export function finishResearch(turn: ResearchTurn): void {
    const run = turn.research;
    if (!run || run.snapshot.state !== 'running') return;
    try {
        const answer = typeof turn.fullContent === 'string' ? turn.fullContent : '';
        const citations = run.snapshot.mode === 'research' ? citationCheck(answer, seenPages(turn, run)) : null;
        setSources(run, sourceCounts(run, turn.webSearches));
        endPhase(run, 'write', 'done');
        completeRun(run, 'done', { citations });
    } catch (e) {
        log.warn('[Research] closing the run failed:', (e as Error).message);
    }
}

/** The write phase starts, naming the model that writes. */
export function startWritePhase(run: ResearchRun, model: RoleModel): void {
    startPhase(run, 'write', { tier: model.tier, modelId: model.modelId });
}
