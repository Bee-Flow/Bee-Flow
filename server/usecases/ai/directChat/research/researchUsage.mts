/**
 * One usage row per model call of an Investigate run (planner, researchers, gap check), in the monitoring store.
 *
 * The rows count against the per-type `swarm` subscription limit (agent_type 'swarm') and roll up per run in the
 * usage breakdown (swarm_run_id; the writer's row carries the same id, usecases/ai/directChat/turnUsage.js). Each
 * row carries the tier its model came from (model_tier) and its own duration. The run's token budget
 * (RESEARCH_MAX_TOKENS) is counted here. Never throws: a monitoring outage is a log line.
 *
 * A run with a host that writes its own rows (`run.host.logCall`, researchRun.mts) counts the call the same way and
 * hands the row to the host instead: an App Studio step logs it against the app (appStudio/aiRuntimeUsage.js).
 */

import { createRequire } from 'node:module';
import type { ResearchRun, ResearchTurn } from './researchRun.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../../telemetry/log') as { warn: (...a: unknown[]) => void };

export type ResearchRole = 'planner' | 'researcher' | 'reviewer';

export interface ResearchCall {
    role: ResearchRole; stepId: string | null; modelId: string; tier: string;
    usage: unknown; stopReason?: string | null; startedAt: number;
}

export interface UsageFields { prompt_tokens?: number; completion_tokens?: number; [k: string]: unknown }
type UsageStore = { logUsage: (row: Record<string, unknown>) => Promise<unknown> };

/** The normalised token counts of a call's raw usage. */
export function usageFieldsOf(usage: unknown): UsageFields {
    try {
        const { usageLogFields } = nodeRequire('../../../../core/providers/usageNormalizer') as { usageLogFields: (u: unknown) => UsageFields };
        return usageLogFields(usage) || {};
    } catch {
        return {};
    }
}

/** Adds a call's tokens to the run's counters. */
export function countCall(run: ResearchRun, fields: UsageFields): void {
    const input = Number(fields.prompt_tokens) || 0;
    const output = Number(fields.completion_tokens) || 0;
    run.usage.calls += 1;
    run.usage.inputTokens += input;
    run.usage.outputTokens += output;
    run.tokensUsed += input + output;
}

export async function logResearchCall(turn: ResearchTurn, run: ResearchRun, p: ResearchCall, store?: UsageStore): Promise<void> {
    const fields = usageFieldsOf(p.usage);
    countCall(run, fields);
    const own = run.host?.logCall;
    if (own) {
        try { await own(p, fields); } catch (e) { log.warn('[Research] usage row not written:', (e as Error).message); }
        return;
    }
    try {
        const usageStore = store ?? (nodeRequire('../../../../stores/usageStore') as UsageStore);
        await usageStore.logUsage({
            user_id: turn.userId,
            organization_id: turn.userOrgId || null,
            conversation_id: turn.convId || null,
            agent_name: 'research',
            agent_type: 'swarm',
            agent_id: `research:${p.role}:${p.stepId ?? 'run'}`,
            source: 'research',
            model: p.modelId,
            ...fields,
            stop_reason: p.stopReason ?? null,
            duration_ms: Math.max(0, Date.now() - p.startedAt),
            model_tier: p.tier,
            swarm_run_id: run.runId,
        });
    } catch (e) {
        log.warn('[Research] usage row not written:', (e as Error).message);
    }
}
