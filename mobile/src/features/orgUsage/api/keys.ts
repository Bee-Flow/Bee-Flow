/**
 * Query keys for the organisation's usage reports. Keyed on the range PRESET,
 * not on its timestamps: a window that ends "now" would otherwise be a new key
 * on every render. A revealed read has a key of its own: it must never be
 * answered from a pseudonymous one, nor kept once nothing shows it.
 */

import type { RangePreset } from '../model/range';
import type { BreakdownReport } from '../model/types';

const mode = (reveal: boolean) => (reveal ? 'revealed' : 'pseudonymous');

export const orgUsageKeys = {
    overview: (range: RangePreset) => ['orgUsage', 'overview', range] as const,
    breakdown: (report: BreakdownReport, range: RangePreset) => ['orgUsage', 'breakdown', report, range] as const,
    feedback: (range: RangePreset, reveal: boolean) => ['orgUsage', 'feedback', mode(reveal), range] as const,
    terminations: (range: RangePreset, reveal: boolean) => ['orgUsage', 'terminations', mode(reveal), range] as const,
    plan: (orgId: string) => ['orgUsage', 'plan', orgId] as const,
    adoption: (part: 'summary' | 'areas' | 'studio' | 'groups', range: RangePreset, group: string) =>
        ['orgUsage', 'adoption', part, range, group] as const,
    people: (range: RangePreset, group: string, reveal: boolean) =>
        ['orgUsage', 'adoption', 'people', mode(reveal), range, group] as const,
};
