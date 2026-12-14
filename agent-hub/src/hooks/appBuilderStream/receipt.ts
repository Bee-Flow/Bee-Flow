/**
 * The receipt under an answer of the App Studio assistant in the Data area: tokens read (and how
 * many of them came from the provider's cache), tokens written, tool calls and time. The server
 * sends it as the SSE event `receipt` and keeps it on the saved reply, so a reload shows it too.
 */
export interface TurnReceipt {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    toolCalls: number;
    ms: number;
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** A receipt from the stream or a saved reply, or null when it is not one. */
export function receiptOf(v: unknown): TurnReceipt | null {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
    const r = v as Record<string, unknown>;
    if (typeof r.inputTokens !== 'number' || typeof r.outputTokens !== 'number' || typeof r.ms !== 'number') return null;
    return { inputTokens: count(r.inputTokens), outputTokens: count(r.outputTokens), cachedTokens: count(r.cachedTokens), toolCalls: count(r.toolCalls), ms: count(r.ms) };
}

/** Seconds with one decimal under ten, whole seconds above. */
export function receiptSeconds(ms: number): string {
    const s = ms / 1000;
    return s < 10 ? s.toFixed(1) : String(Math.round(s));
}
