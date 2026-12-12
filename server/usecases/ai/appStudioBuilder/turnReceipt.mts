/**
 * The receipt under an answer of the assistant in the Data area: the tokens the turn read and
 * wrote, how many of the read ones came from the provider's cache, its tool calls and how long it
 * took. Built from what the turn already counts (the usage totals of its rounds, its start time),
 * sent as the SSE event `receipt` before `done`, and kept on the saved reply so it reads the same
 * after a reload (turnRecord.mts assistantEntry).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { usageTotalsLogFields } = nodeRequire('../../../core/providers/usageNormalizer') as {
    usageTotalsLogFields(totals: unknown): { prompt_tokens?: number; completion_tokens?: number; cached_tokens?: number };
};

export type TurnReceipt = { inputTokens: number; outputTokens: number; cachedTokens: number; toolCalls: number; ms: number };

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** The receipt of a turn from its usage totals, its tool calls and its start (ms since the epoch). */
export function turnReceipt(o: { usageTotals: unknown; toolCalls: number; startedAt: number; now?: number }): TurnReceipt {
    const u = usageTotalsLogFields(o.usageTotals);
    const now = o.now ?? Date.now();
    return {
        inputTokens: count(u.prompt_tokens),
        outputTokens: count(u.completion_tokens),
        cachedTokens: count(u.cached_tokens),
        toolCalls: count(o.toolCalls),
        ms: Math.max(0, Math.round(now - o.startedAt)),
    };
}

/** A receipt as saved and restored: only its known numbers, or null for anything else. */
export function cleanReceipt(v: unknown): TurnReceipt | null {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
    const r = v as Record<string, unknown>;
    if (typeof r.inputTokens !== 'number' || typeof r.outputTokens !== 'number' || typeof r.ms !== 'number') return null;
    return { inputTokens: count(r.inputTokens), outputTokens: count(r.outputTokens), cachedTokens: count(r.cachedTokens), toolCalls: count(r.toolCalls), ms: count(r.ms) };
}

/** A turn in the Data area ends with its receipt, shown under the answer and kept with it. */
export function sendDataReceipt(send: (event: string, data: unknown) => void, turn: { toolCallCount: number; receipt?: TurnReceipt }, o: { dataView: unknown; usageTotals: unknown; startedAt: number }): void {
    if (!o.dataView) return;
    turn.receipt = turnReceipt({ usageTotals: o.usageTotals, toolCalls: turn.toolCallCount, startedAt: o.startedAt });
    send('receipt', turn.receipt);
}
