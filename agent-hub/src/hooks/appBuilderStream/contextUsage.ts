/** Validate just the counters Studio shows. Provider payloads, prompt text
 * and routing identifiers never belong in the context view. */
export interface ModelUsage {
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    createdTokens: number;
    observedInput: number;
    observedRounds: number;
    rounds: number;
}

export interface ContextWindow {
    window: number;
    estimatedInput: number;
    inputLimit: number;
    maxOutput: number;
    removedHistory: number;
    removedRounds: number;
    available: number;
    offered: number;
}

function readCounts<K extends string>(raw: unknown, fields: readonly K[]): Record<K, number> | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const values = {} as Record<K, number>;
    for (const key of fields) {
        const n = (raw as Record<string, unknown>)[key];
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return undefined;
        values[key] = n;
    }
    return values;
}

export function readModelUsage(raw: unknown): ModelUsage | undefined {
    const usage = readCounts(raw, [
        'inputTokens', 'outputTokens', 'cachedTokens', 'createdTokens', 'observedInput', 'observedRounds', 'rounds',
    ]);
    if (!usage?.rounds || usage.observedRounds > usage.rounds || usage.observedInput > usage.inputTokens) return;
    if (usage.cachedTokens > usage.observedInput || (!usage.observedRounds && usage.observedInput)) return;
    return usage;
}

export function readContextWindow(raw: unknown): ContextWindow | undefined {
    const info = readCounts(raw, [
        'estimatedInput', 'window', 'inputLimit', 'maxOutput', 'removedHistory', 'removedRounds', 'available', 'offered',
    ]);
    if (!info?.inputLimit || info.inputLimit > info.window || info.offered > info.available) return;
    return info;
}
