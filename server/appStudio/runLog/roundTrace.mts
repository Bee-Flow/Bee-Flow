/**
 * The model rounds of an AI step's tool loop in the run log (app_get_run): per round its
 * duration, how many tool calls the model asked for, and the input / output / cached tokens when
 * the provider reported them. With the lookup_table calls between them (lookupTrace.mts) a reader
 * sees round 1 → its lookups → round 2 → … → the final answer, and why a step took that long.
 *
 * observedLoopClient(client) is the LLM client with `chat` timed: llmClient.runToolLoop calls
 * `this.chat` once per round, so running the loop on it records every round and changes nothing
 * about how the loop runs. Outside a run-log frame it is the client itself.
 *
 * Required by aiRuntime.js, which agent-hub's typecheck follows: local modules are required,
 * not imported (as ./aiUsage.mts does).
 */

import { createRequire } from 'node:module';
import type { StepTrace } from './runTrace.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Trace = typeof import('./runTrace.mts');
type ChatFn = (modelId: string, messages: unknown[], options?: Obj) => Promise<Obj | null | undefined>;

const trace = (): Trace => nodeRequire('./runTrace.mts') as Trace;

/** What kind of round a chat call of runToolLoop is, read from its options. */
function roundKind(options: Obj | undefined): string {
    const tools = options?.tools;
    if (!Array.isArray(tools)) return 'final_after_round_cap';
    return options?.toolChoice === 'auto' ? 'round' : 'forced_answer';
}

function tokensOf(usage: unknown): Obj {
    if (!usage || typeof usage !== 'object') return {};
    try {
        const { usageLogFields } = nodeRequire('../../core/providers/usageNormalizer') as { usageLogFields: (u: unknown) => Obj };
        const f = usageLogFields(usage);
        const n = (v: unknown): number => Math.max(0, Math.floor(Number(v) || 0));
        return {
            inputTokens: n(f.prompt_tokens), outputTokens: n(f.completion_tokens),
            ...(n(f.cached_tokens) ? { cachedTokens: n(f.cached_tokens) } : {}),
        };
    } catch {
        return {};
    }
}

/** One model round of the current step. */
export function traceRound(t: StepTrace, o: { kind: string; ms: number; result: Obj | null | undefined; failed: boolean }): void {
    const ms = Math.max(0, Math.round(o.ms));
    t.rounds += 1;
    t.modelMs += ms;
    const toolCalls = Array.isArray(o.result?.toolCalls) ? (o.result?.toolCalls as unknown[]).length : 0;
    trace().pushTraceEvent(t, {
        type: 'model', round: t.rounds, kind: o.kind, ms,
        ...(o.failed ? { failed: true } : { toolCalls, ...tokensOf(o.result?.usage) }),
    });
}

/** The client with every `chat` call recorded as a round of the current step; the client itself outside a step. */
export function observedLoopClient<C extends { chat: ChatFn }>(client: C): C {
    if (!trace().inFrame()) return client;
    const observed = Object.create(client) as C;
    observed.chat = async function chat(this: C, modelId, messages, options) {
        const t = trace().currentStepTrace();
        const t0 = Date.now();
        try {
            const result = await client.chat.call(this, modelId, messages, options);
            if (t) traceRound(t, { kind: roundKind(options), ms: Date.now() - t0, result, failed: false });
            return result;
        } catch (e) {
            if (t) traceRound(t, { kind: roundKind(options), ms: Date.now() - t0, result: null, failed: true });
            throw e;
        }
    };
    return observed;
}
