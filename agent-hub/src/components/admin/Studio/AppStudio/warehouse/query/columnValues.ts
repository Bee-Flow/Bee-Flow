import type { Row } from '@/api/studioWarehouse';
import type { ColumnProfile } from './ProfileHeader';
import type { StepDraft } from './stepModel';

export type Choice = { value: string | null; count: number };
export type FilterDraft = Extract<StepDraft, { kind: 'filter' }>;

// Use only a type that the step editor can serialise again without losing a value.
// In particular, an empty cell is not the same as a cell holding an empty string.
function sample(value: unknown, type?: string): string | null | undefined {
    if (value === null) return null;
    if (typeof value !== 'string' && typeof value !== 'number') return;
    const text = String(value);
    if (!text.trim() || text.length > 200) return;
    if (type !== 'number') return text;
    const n = Number(text);
    if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER) return;
    if (typeof value === 'string' && String(n) !== text.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')) return;
    return String(n);
}

/** Nothing from a hidden or unprofiled column becomes a one-click filter literal. */
export function columnChoices(profile: ColumnProfile, rows: Row[]): Choice[] {
    if (profile.personal || profile.rows === undefined || !['text', 'number', 'date', 'datetime'].includes(profile.type ?? '')) return [];
    const counts = new Map<string | null, number>();
    for (const row of rows.slice(0, 50)) {
        if (!Object.hasOwn(row, profile.key)) continue;
        const value = sample(row[profile.key], profile.type);
        if (value !== undefined) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return Array.from(counts, ([value, count]) => ({ value, count }));
}

export function selectionFilter(field: string, values: (string | null)[]): FilterDraft {
    return {
        kind: 'filter', match: values.length > 1 ? 'any' : 'all',
        clauses: values.map((value) => ({ field, op: value === null ? 'isNull' : 'eq', value: value ?? '' })),
    };
}
