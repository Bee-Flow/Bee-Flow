import type { RunFilters } from '../../stores/automationStore/runs.js';

type Query = Partial<Record<'status' | 'triggerKind' | 'trigger' | 'mode' | 'automationId'
    | 'kind' | 'since' | 'until' | 'q' | 'startedBy' | 'tests', string>>;

function csv(value?: string): string[] | undefined {
    return value?.trim() ? value.split(',').map(s => s.trim()).filter(Boolean) : undefined;
}

/** Keep both history lists and their facet counts on the same criteria. */
export function parseRunFilters(q: Query, userId: string): RunFilters {
    const filters: RunFilters = {};
    const status = csv(q.status); if (status) filters.status = status;
    const triggerKind = csv(q.triggerKind || q.trigger); if (triggerKind) filters.triggerKind = triggerKind;
    const mode = csv(q.mode); if (mode) filters.mode = mode;
    if (q.automationId) filters.automationId = q.automationId;
    if (q.kind) filters.kind = q.kind;
    if (q.since) filters.sinceTs = q.since;
    if (q.until) filters.untilTs = q.until;
    if (q.q) filters.q = q.q;
    if (q.startedBy) filters.startedBy = q.startedBy === 'me' ? userId : q.startedBy;
    if (q.tests && q.tests !== 'include') filters.tests = q.tests;
    return filters;
}
