// Only engine-owned codes can leave the runner. No settings, tool responses,
// identifiers or free text in a reason, including when output is redacted.
const reasons = new Set([
    'disabled', 'note', 'parallel_answered',
    'arrayref_unresolved', 'overref_unresolved', 'aggregate_field_absent', 'summarize_field_absent',
    'flatten_no_match', 'datetime_unresolved_input', 'table_source_unresolved',
    'datatable_column_unknown', 'datatable_filter_unresolved', 'datatable_values_unresolved',
    'knowledge_write_empty', 'knowledge_write_no_kb', 'knowledge_write_too_long', 'knowledge_write_refused',
    'kb_query_log_no_kb', 'kb_query_log_unavailable',
    'no_service_email', 'no_owner_email', 'not_sent', 'would_fail_live', 'synthetic_input', 'synthetic_source',
]);

export function storedSkipReason(status: unknown, reason: unknown, type?: unknown): string | null {
    if (status !== 'skipped' || typeof reason !== 'string' || !reason) return null;
    if (reasons.has(reason)) return reason;
    return type === 'kb_query_log' ? 'kb_query_log_unavailable' : null;
}

// A note, a disabled action or an intentionally empty write is expected to
// do nothing. A resolved list of zero items is a normal success, too.
const expected = new Set(['disabled', 'note', 'parallel_answered', 'knowledge_write_empty']);

export function missedStep(row: { status?: unknown; skippedReason?: unknown }): boolean {
    const reason = storedSkipReason(row.status, row.skippedReason);
    return reason !== null && !expected.has(reason);
}

export function simulatedSkip(code: unknown): boolean {
    return code === 'synthetic_source' || code === 'synthetic_input';
}
