/**
 * The Spend tab's rules: when the period's cost is "over budget" (a fixed
 * threshold on the web), which report each sub-tab reads, and the colour of the
 * monthly budget bar. Ported from agent-hub spend/SpendTab.tsx, SpendHero.tsx
 * and config/analyticsConfig.ts; `spend.lockstep.test.ts` pins them.
 */

import type { SpendSub } from './tabs';
import type { BreakdownReport } from './types';

/** analyticsConfig.ts OVERVIEW_COST_ALERT: the period cost above which Spend warns. */
export const OVERVIEW_COST_ALERT = 200;

export type OverBudget = 'none' | 'amber' | 'red';

export function overBudget(cost: number): OverBudget {
    if (!(cost > OVERVIEW_COST_ALERT)) return 'none';
    return cost > OVERVIEW_COST_ALERT * 2 ? 'red' : 'amber';
}

export type BudgetTone = 'error' | 'warning' | 'success';

export function budgetTone(pct: number): BudgetTone {
    if (pct >= 95) return 'error';
    if (pct >= 80) return 'warning';
    return 'success';
}

/** The share of a monthly cap used, 0..100; 0 without a cap. */
export function budgetPct(used: number, cap: number | null): number {
    return cap && cap > 0 ? Math.min(100, (used / cap) * 100) : 0;
}

/** The breakdown report a Spend sub-tab lists, and the deeper ones it links to. */
export const SPEND_REPORTS: Readonly<Record<SpendSub, { main: BreakdownReport; more: readonly BreakdownReport[] }>> = {
    models: { main: 'models', more: [] },
    people: { main: 'users', more: ['models-by-user'] },
    agents: { main: 'agents', more: ['models-by-agent'] },
    sources: { main: 'sources', more: [] },
    services: { main: 'azure', more: [] },
};
