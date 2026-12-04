/**
 * The Overview: the one-minute read (the web's OverviewTab). Four key figures
 * with their change since the previous period, what needs attention (only when
 * something does), the cost per period, where the AI goes and the models that
 * cost most. The adoption figures need `advanced_usage_monitoring`; without it
 * the tiles and lists that depend on them are left out. Depth lives in the
 * Adoption and Spend tabs.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { useUserRefresh } from '@/shared/patterns';
import { ErrorState, GroupedScroll, ListSkeleton, NoteRow, Text } from '@/shared/ui';

import { AreaRows } from './AreaRows';
import { AttentionGroup } from './AttentionGroup';
import { OverviewKpis } from './OverviewKpis';
import { TopModelsGroup } from './TopModelsGroup';
import { UsageTotalsGroup } from './UsageTotalsGroup';
import { WeeklyAreaChart } from './WeeklyAreaChart';
import { useAdoptionAreas, useAdoptionStudio, useAdoptionSummary, useBreakdown } from '../hooks/queries';
import type { UsageFacts } from '../hooks/useUsageFacts';
import { attentionRows } from '../model/attention';
import { deriveRangeParams, type RangePreset } from '../model/range';
import type { ReportTabId } from '../model/tabs';

export interface TabProps {
    range: RangePreset;
    facts: UsageFacts;
    advanced: boolean;
    onOpenTab: (tab: ReportTabId, sub?: string) => void;
}

export function OverviewPane({ range, facts, advanced, onOpenTab }: TabProps) {
    const t = useTranslation();
    const { overview, currency, showTokens, isCustomerView } = facts;
    const summary = useAdoptionSummary(range, '', advanced).data ?? null;
    const areas = useAdoptionAreas(range, '', advanced).data ?? null;
    const studio = useAdoptionStudio(range, '', advanced).data ?? null;
    const models = useBreakdown('models', range, true);
    const refresh = useUserRefresh(() => overview.refetch());
    if (overview.isLoading) return <ListSkeleton rows={5} />;
    if (overview.isError || !overview.data) {
        return <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />;
    }
    const { totals, timeline } = overview.data;
    const modelRows = models.data ?? [];
    const attention = attentionRows({
        summary,
        studio,
        models: modelRows.map((m) => ({ model: m.model, calls: m.calls ?? 0, cost: m.cost })),
        isCustomerView,
        currency,
        t,
    });
    return (
        <GroupedScroll refresh={refresh}>
            <OverviewKpis
                totals={totals}
                timeline={timeline}
                summary={summary}
                showTokens={showTokens}
                currency={currency}
                days={deriveRangeParams(range).days}
                onOpenTab={onOpenTab}
            />
            <AttentionGroup rows={attention} onOpenTab={onOpenTab} />
            <UsageTotalsGroup totals={totals} timeline={timeline} currency={currency} />
            {areas && areas.weeks.length > 0 ? <WeeklyAreaChart weeks={areas.weeks} currency={currency} /> : null}
            {areas ? <AreaRows areas={areas.areas} currency={currency} showCalls={showTokens && !isCustomerView} /> : null}
            {isCustomerView ? null : (
                <TopModelsGroup models={modelRows} currency={currency} onOpenSpend={() => onOpenTab('spend', 'models')} />
            )}
            <NoteRow>
                <Text variant="caption" tone="tertiary">
                    {t('usage.ov_footnote', 'Costs are estimates at list price. Documents and Datatables are not metered yet; their AI use is not in these figures.')}
                </Text>
            </NoteRow>
        </GroupedScroll>
    );
}
