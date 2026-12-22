/** Whole-window counts from the server. Missing fields mean this view is unavailable. */
export function shieldCallCounts(summary: Record<string, unknown> | null | undefined) {
    const count = (key: string) => {
        const value = summary?.[key];
        if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) return null;
        const n = Number(value);
        return Number.isSafeInteger(n) && n >= 0 ? n : null;
    };
    return {
        local: count('pii_local_count'),
        external: count('pii_external_count'),
        unresolved: count('pii_unresolved_count'),
        blocked: count('pii_blocked_count'),
        error: count('pii_error_count'),
        success: count('pii_success_count'),
        unchecked: count('unchecked_count'),
    };
}
