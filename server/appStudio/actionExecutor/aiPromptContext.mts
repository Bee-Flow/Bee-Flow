/**
 * Preserve complete rows when a source exceeds the model's context budget.
 * Arrays shed trailing rows. Objects shed rows of their largest list first,
 * retaining adjacent scalar fields. Both forms carry an omission count.
 */
export const MAX_PROMPT_CONTEXT_CHARS = 8000;

function shrinkToFit(value: Record<string, unknown> | unknown[]) {
    if (Array.isArray(value)) {
        for (let kept = value.length; kept > 0; kept -= Math.max(1, Math.floor(kept / 10))) {
            const out = JSON.stringify({
                rows: value.slice(0, kept),
                _afgekapt: `${value.length - kept} van ${value.length} rijen weggelaten`,
            });
            if (out.length <= MAX_PROMPT_CONTEXT_CHARS) return out;
        }
        return JSON.stringify({ rows: [], _afgekapt: `${value.length} rijen weggelaten: te groot voor de context` });
    }

    const arrayKeys = Object.keys(value)
        .filter((k) => Array.isArray(value[k]) && value[k].length)
        .sort((a, b) => JSON.stringify(value[b]).length - JSON.stringify(value[a]).length);

    const dropped: Record<string, string> = {};
    const shrunk = { ...value };
    for (const key of arrayKeys) {
        const rows = value[key] as unknown[];
        for (let kept = rows.length; kept >= 0; kept -= Math.max(1, Math.floor(kept / 10) || 1)) {
            shrunk[key] = rows.slice(0, kept);
            dropped[key] = `${rows.length - kept} van ${rows.length} weggelaten`;
            const out = JSON.stringify({ ...shrunk, _afgekapt: dropped });
            if (out.length <= MAX_PROMPT_CONTEXT_CHARS) return out;
            if (kept === 0) break;
        }
    }
    // Even the scalar fields exceed the budget. Keep a visible omission.
    return JSON.stringify({ _afgekapt: 'context te groot' }).slice(0, MAX_PROMPT_CONTEXT_CHARS);
}

export function serializePromptContext(value: unknown): string {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value.slice(0, MAX_PROMPT_CONTEXT_CHARS);
    // Empty selections provide no evidence and need no context header.
    if (Array.isArray(value) && value.length === 0) return '';
    try {
        const full = JSON.stringify(value);
        if (full.length <= MAX_PROMPT_CONTEXT_CHARS) return full;
        return shrinkToFit(value as Record<string, unknown>);
    } catch {
        return '';
    }
}
