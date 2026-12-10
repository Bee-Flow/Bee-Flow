/**
 * The AI calls of ONE step, collected while it runs (AsyncLocalStorage, so no executor
 * signature changes). The run log wraps a step in `captureStep`; aiRuntime's usage hook calls
 * `noteAiCall` for every model call, which is a no-op outside a frame. Only counts, model ids,
 * tiers and the estimated cost travel here: never a prompt or an answer. Imports nothing local
 * (it sits under the executor and the runners alike).
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export type AiCall = {
    model: string | null; tier: string | null; promptTokens: number; completionTokens: number;
    cost: number | null; currency: string | null;
};

export type AiSummary = {
    calls: number; promptTokens: number; completionTokens: number; model: string | null; tier: string | null;
    cost: number | null; currency: string | null;
};

/** Calls kept per step frame (a tool loop of a chat makes many). Beyond it they are still counted. */
export const MAX_CALLS_PER_FRAME = 200;

/**
 * What an AI step did inside, in order: the model rounds of its tool loop (roundTrace.mts) and
 * the lookup_table calls between them (lookupTrace.mts). Counts, durations, table and column
 * names, the model's own search words and the notes the model got: never a row or a prompt.
 */
export type TraceEvent = Record<string, unknown>;
export type StepTrace = {
    stepMs: number | null;
    rounds: number; modelMs: number;
    lookupCalls: number; lookupMs: number; maxLookupCalls: number | null; lookupCapHit: boolean; refusedLookups: number;
    events: TraceEvent[]; omitted: number;
};

/** Events kept per step: every model round, and at most MAX_TRACE_LOOKUPS lookup calls among them. */
export const MAX_TRACE_EVENTS = 40;
export const MAX_TRACE_LOOKUPS = 20;

type Frame = { calls: AiCall[]; extra: number; extraPrompt: number; extraCompletion: number; trace: StepTrace | null };

const storage = new AsyncLocalStorage<Frame>();

export function emptyStepTrace(): StepTrace {
    return {
        stepMs: null, rounds: 0, modelMs: 0, lookupCalls: 0, lookupMs: 0, maxLookupCalls: null, lookupCapHit: false,
        refusedLookups: 0, events: [], omitted: 0,
    };
}

/** Run `fn` with a fresh frame; its AI calls (and the trace of its tool loop, when it had one) come back beside its value. */
export async function captureStep<T>(fn: () => Promise<T> | T): Promise<{ value: T; ai: AiSummary | null; trace: StepTrace | null }> {
    const frame: Frame = { calls: [], extra: 0, extraPrompt: 0, extraCompletion: 0, trace: null };
    const t0 = Date.now();
    const value = await storage.run(frame, fn);
    if (frame.trace) frame.trace.stepMs = Date.now() - t0;
    return { value, ai: summarizeAi(frame), trace: frame.trace };
}

/** The trace of the current step frame (made on first use), or null outside one. */
export function currentStepTrace(): StepTrace | null {
    const frame = storage.getStore();
    if (!frame) return null;
    if (!frame.trace) frame.trace = emptyStepTrace();
    return frame.trace;
}

const lookupEvents = (t: StepTrace): number => t.events.filter((e) => e.type === 'lookup').length;

/** One event, within the bounds: past them it is only counted (`omitted`). */
export function pushTraceEvent(trace: StepTrace, event: TraceEvent): void {
    const full = trace.events.length >= MAX_TRACE_EVENTS
        || (event.type === 'lookup' && lookupEvents(trace) >= MAX_TRACE_LOOKUPS);
    if (full) { trace.omitted += 1; return; }
    trace.events.push(event);
}

/** Two attempts of one step (a retry) as one trace: counts add up, events follow each other within the bounds. */
export function mergeStepTraces(a: StepTrace | null, b: StepTrace | null): StepTrace | null {
    if (!a || !b) return a ?? b;
    const out: StepTrace = {
        stepMs: (a.stepMs ?? 0) + (b.stepMs ?? 0), rounds: a.rounds + b.rounds, modelMs: a.modelMs + b.modelMs,
        lookupCalls: a.lookupCalls + b.lookupCalls, lookupMs: a.lookupMs + b.lookupMs,
        maxLookupCalls: b.maxLookupCalls ?? a.maxLookupCalls, lookupCapHit: a.lookupCapHit || b.lookupCapHit,
        refusedLookups: a.refusedLookups + b.refusedLookups, events: [...a.events], omitted: a.omitted + b.omitted,
    };
    const attempt = Math.max(1, ...a.events.map((e) => Number(e.attempt) || 1)) + 1;
    for (const e of b.events) pushTraceEvent(out, { ...e, attempt });
    return out;
}

/** True inside a captureStep frame (a caller can skip rating a call nobody records). */
export function inFrame(): boolean {
    return storage.getStore() !== undefined;
}

/** One model call; no-op outside a captureStep frame. Past MAX_CALLS_PER_FRAME only its tokens count. */
export function noteAiCall(call: AiCall): void {
    const frame = storage.getStore();
    if (!frame) return;
    if (frame.calls.length < MAX_CALLS_PER_FRAME) { frame.calls.push(call); return; }
    frame.extra += 1;
    frame.extraPrompt += call.promptTokens || 0;
    frame.extraCompletion += call.completionTokens || 0;
}

/**
 * The calls of a frame as one line: summed tokens, the last model and tier (a step uses one),
 * the cost of the calls in the first currency seen (prices of one step share a currency).
 */
export function summarizeAi(frame: Partial<Omit<Frame, 'trace'>> & { calls: AiCall[] }): AiSummary | null {
    const extra = frame.extra ?? 0;
    if (!frame.calls.length && !extra) return null;
    let promptTokens = frame.extraPrompt ?? 0; let completionTokens = frame.extraCompletion ?? 0;
    let cost: number | null = null; let currency: string | null = null;
    let model: string | null = null; let tier: string | null = null;
    for (const c of frame.calls) {
        promptTokens += c.promptTokens || 0;
        completionTokens += c.completionTokens || 0;
        if (c.model) model = c.model;
        if (c.tier) tier = c.tier;
        if (c.cost === null || !Number.isFinite(c.cost) || !c.currency) continue;
        if (currency === null) currency = c.currency;
        if (c.currency === currency) cost = (cost ?? 0) + c.cost;
    }
    return {
        calls: frame.calls.length + extra, promptTokens, completionTokens, model, tier,
        cost: cost === null ? null : Math.round(cost * 1e6) / 1e6, currency,
    };
}
