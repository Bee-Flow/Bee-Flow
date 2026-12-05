/**
 * The report tabs of Usage & Monitoring and the sub-tabs inside them, and
 * which of them a plan may open. Ported from the web's monitoring pages
 * (monitoring.constants.ts: PAGES, the `advanced_usage_monitoring` gate) and the
 * sub-tab lists of AdoptionTab, SpendTab and QualityTab. The web shows Feedback
 * and Terminations as their own pages; the phone keeps them as Quality sub-tabs.
 */

import type { IconName } from '@/shared/ui';

export type ReportTabId = 'overview' | 'adoption' | 'spend' | 'quality';

export interface ReportTab {
    id: ReportTabId;
    labelKey: string;
    labelFallback: string;
    icon: IconName;
}

export const REPORT_TABS: readonly ReportTab[] = [
    { id: 'overview', labelKey: 'admin_nav.mon_overview', labelFallback: 'Overview', icon: 'BarChart3' },
    { id: 'adoption', labelKey: 'admin_nav.mon_adoption', labelFallback: 'Adoption', icon: 'Users' },
    { id: 'spend', labelKey: 'admin_nav.mon_spend', labelFallback: 'Spend', icon: 'Coins' },
    { id: 'quality', labelKey: 'usage.tab_quality', labelFallback: 'Quality', icon: 'ThumbsUp' },
];

export const ADOPTION_SUBS = ['studio', 'people', 'groups', 'areas'] as const;
export type AdoptionSub = (typeof ADOPTION_SUBS)[number];

export const SPEND_SUBS = ['models', 'people', 'agents', 'sources', 'services'] as const;
export type SpendSub = (typeof SPEND_SUBS)[number];

export const QUALITY_SUBS = ['feedback', 'terminations'] as const;
export type QualitySub = (typeof QUALITY_SUBS)[number];

/** Where a tab opens: the tab, and optionally one of its sub-tabs. */
export interface TabTarget {
    tab: ReportTabId;
    sub?: string;
}

/** Feedback and Terminations open as Quality sub-tabs; the web's merged Usage page opens Spend. */
export function resolveReport(id: string): TabTarget | null {
    if (id === 'feedback' || id === 'terminations') return { tab: 'quality', sub: id };
    if (id === 'usage') return { tab: 'spend' };
    const tab = REPORT_TABS.find((candidate) => candidate.id === id);
    return tab ? { tab: tab.id } : null;
}

/** Every non-Overview tab needs `advanced_usage_monitoring` (Enterprise+). */
export function visibleTabs(advanced: boolean): readonly ReportTab[] {
    return advanced ? REPORT_TABS : REPORT_TABS.filter((tab) => tab.id === 'overview');
}

/** The tab to show: a plan without the feature is bounced to Overview. */
export function activeTab(wanted: ReportTabId, advanced: boolean): ReportTabId {
    return advanced ? wanted : 'overview';
}

export function seedSub<T extends string>(options: readonly T[], id: string | undefined, fallback: T): T {
    return options.find((option) => option === id) ?? fallback;
}
