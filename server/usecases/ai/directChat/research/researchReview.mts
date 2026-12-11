/**
 * The gap check of an Investigate run: one forced-tool call (submit_review) on the reviewer's model over the notes
 * of the first round. It may add a few follow-up steps (round 2, ids f1..fN) and lists where sources disagree.
 * A failed or empty answer counts as "complete": the writer then works with what is there.
 */

import { createRequire } from 'node:module';
import type { ResearchLimits } from './researchLimits.mts';
import { clientStopped, runCall, type ResearchRun, type ResearchTurn } from './researchRun.mts';
import type { ResearchToolSet } from './researchTools.mts';
import { forcedOptions, newestQuestion, readStep, todayOf, tokenised, type ChatForcedTool, type PlanStep, type ResearchPlan } from './researchPlan.mts';
import { reviewToolDef, reviewerPrompt } from './researchPrompts.mts';
import { resolveRoleModel } from './researchModels.mts';
import { logResearchCall } from './researchUsage.mts';
import type { StepResult } from './researchWorker.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../../telemetry/log') as { warn: (...a: unknown[]) => void };

export interface ReviewResult { complete: boolean; followUps: PlanStep[]; conflicts: string[] }

const MAX_CONFLICTS = 6;
const CONFLICT_MAX = 300;
const NEWEST_MAX = 2000;
export const COMPLETE: ReviewResult = Object.freeze({ complete: true, followUps: [], conflicts: [] }) as ReviewResult;

/** The reviewer's answer, clamped: follow-ups get round 2 and ids f{nextIndex}.., at most 6 conflicts. */
export function readReview(structured: unknown, limits: Pick<ResearchLimits, 'followUpSteps'>, tools: Pick<ResearchToolSet, 'available'>, nextIndex: number = 1): ReviewResult {
    if (!structured || typeof structured !== 'object' || Array.isArray(structured)) return { ...COMPLETE, followUps: [], conflicts: [] };
    const r = structured as Record<string, unknown>;
    const conflicts = (Array.isArray(r.conflicts) ? r.conflicts : [])
        .filter((c): c is string => typeof c === 'string' && c.trim() !== '')
        .slice(0, MAX_CONFLICTS)
        .map((c) => c.trim().slice(0, CONFLICT_MAX));
    const complete = r.complete !== false;
    const followUps: PlanStep[] = [];
    if (!complete && tools.available.length > 0) {
        for (const item of Array.isArray(r.followUps) ? r.followUps : []) {
            if (limits.followUpSteps > 0 && followUps.length >= limits.followUpSteps) break;
            const step = readStep(item, `f${nextIndex + followUps.length}`, 2, tools.available);
            if (step) followUps.push(step);
        }
    }
    return { complete: complete || followUps.length === 0, followUps, conflicts };
}

function reviewMessages(turn: ResearchTurn, run: ResearchRun, plan: ResearchPlan, results: readonly StepResult[], tools: ResearchToolSet) {
    const byId = new Map(results.map((r) => [r.stepId, r]));
    const system = reviewerPrompt({
        today: todayOf(turn).today, newest: newestQuestion(turn).slice(0, NEWEST_MAX), title: plan.title, context: plan.context || '(none)',
        language: plan.language, maxFollowUps: run.limits.followUpSteps, available: tools.available,
        steps: plan.steps.map((s) => ({ id: s.id, status: byId.get(s.id)?.status ?? 'failed', question: s.question, findings: byId.get(s.id)?.findings ?? '' })),
    });
    return tokenised(turn, [{ role: 'system', content: system }, { role: 'user', content: 'Check the investigation now.' }]);
}

function defaultChatForcedTool(): ChatForcedTool {
    const llmClient = nodeRequire('../../../../core/llm/llmClient') as { chatForcedTool: ChatForcedTool };
    return (modelId, messages, tool, options) => llmClient.chatForcedTool(modelId, messages, tool, options);
}

/** What the reviewer reads: the plan, the notes of its steps and the tools of the run. */
export interface ReviewInput { plan: ResearchPlan; results: readonly StepResult[]; tools: ResearchToolSet }

export async function reviewResearch(turn: ResearchTurn, run: ResearchRun, input: ReviewInput, deps: { chatForcedTool?: ChatForcedTool } = {}): Promise<ReviewResult> {
    const { plan, results, tools } = input;
    const model = await resolveRoleModel(turn, run, run.limits.tiers.reviewer);
    run.snapshot.models.reviewer = { tier: model.tier, modelId: model.modelId };
    const startedAt = Date.now();
    try {
        const forced = deps.chatForcedTool ?? defaultChatForcedTool();
        const messages = reviewMessages(turn, run, plan, results, tools);
        const tool = reviewToolDef({ maxFollowUps: run.limits.followUpSteps, sources: tools.available });
        const options = forcedOptions(run, model, 4000);
        const result = await runCall(run, model.modelId, (signal) => forced(model.modelId, messages, tool, { ...options, signal }));
        await logResearchCall(turn, run, { role: 'reviewer', stepId: null, modelId: model.modelId, tier: model.tier, usage: result?.usage, stopReason: result?.stopReason ?? null, startedAt });
        const nextIndex = plan.steps.filter((s) => s.round === 2).length + 1;
        return readReview(result?.structured, run.limits, tools, nextIndex);
    } catch (e) {
        if (clientStopped(turn)) throw e;
        if (!run.signal.aborted) log.warn('[Research] the gap check failed; writing with the notes there are:', (e as Error).message);
        return { ...COMPLETE, followUps: [], conflicts: [] };
    }
}
