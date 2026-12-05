/**
 * The Spend tab (the web's SpendTab): the period's cost with its change and the
 * monthly budget, then five views of where it went — Models, People, Agents,
 * Sources and Other services. Each view lists its biggest rows and opens the
 * full report (every row, virtualised) on its own screen.
 */

import { useRouter } from 'expo-router';
import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { useUserRefresh } from '@/shared/patterns';
import { Banner, ErrorState, Group, GroupedScroll, ListSkeleton, NavRow, NoteRow, Text } from '@/shared/ui';

import { BreakdownItem } from './BreakdownItem';
import type { TabProps } from './OverviewPane';
import { SpendHero } from './SpendHero';
import { SubTabs } from './SubTabs';
import { useAdoptionSummary, useBreakdown } from '../hooks/queries';
import { fMoney, pctChange } from '../model/format';
import type { RangePreset } from '../model/range';
import { reportTitle, shareOf } from '../model/report';
import { OVERVIEW_COST_ALERT, SPEND_REPORTS, overBudget } from '../model/spend';
import { SPEND_SUBS, seedSub, type SpendSub } from '../model/tabs';
import type { BreakdownReport } from '../model/types';

const PREVIEW = 25;

function Report({ report, range, rank }: { report: BreakdownReport; range: RangePreset; rank: boolean }) {
    const t = useTranslation();
    const router = useRouter();
    const rows = useBreakdown(report, range, true);
    const data = rows.data ?? [];
    return (
        <Group title={reportTitle(report, t)}>
            {rows.isLoading ? <ListSkeleton rows={3} /> : null}
            {!rows.isLoading && data.length === 0 ? (
                <NoteRow>
                    <Text variant="caption" tone="tertiary">{t('usage.no_data_short', 'No data')}</Text>
                </NoteRow>
            ) : null}
            {data.slice(0, PREVIEW).map((row, i) => (
                <BreakdownItem key={row.key} report={report} row={row} rank={rank ? i : 0} share={shareOf(row.cost, data)} />
            ))}
            {data.length > 0 ? (
                <NavRow
                    label={t('mobile.orgUsage.all_rows', 'All {n} rows', { n: data.length })}
                    onPress={() => router.push(`/org/usage/${report}?range=${range}`)}
                    testID={`report-${report}`}
                />
            ) : null}
        </Group>
    );
}

export function SpendPane({ range, facts, advanced, initialSub }: TabProps & { initialSub?: string }) {
    const t = useTranslation();
    const [sub, setSub] = useState<SpendSub>(() => seedSub(SPEND_SUBS, initialSub, 'models'));
    const summary = useAdoptionSummary(range, '', advanced).data ?? null;
    const { overview, plan, currency, showTokens, isCustomerView } = facts;
    const refresh = useUserRefresh(() => overview.refetch());
    if (overview.isLoading) return <ListSkeleton rows={5} />;
    if (overview.isError || !overview.data) {
        return <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />;
    }
    const { totals, timeline } = overview.data;
    const warn = isCustomerView ? 'none' : overBudget(totals.cost);
    const labels: Record<SpendSub, string> = {
        models: t('usage.spend_tab_models', 'Models'),
        people: t('usage.spend_tab_people', 'People'),
        agents: t('usage.spend_tab_agents', 'Agents'),
        sources: t('usage.spend_tab_sources', 'Sources'),
        services: t('usage.spend_tab_services', 'Other services'),
    };
    const descriptions: Record<SpendSub, string> = {
        models: t('usage.spend_desc_models', 'Models: what each model cost, and who and what drove it.'),
        people: t('usage.spend_desc_people', 'People: what each member cost and which models they used.'),
        agents: t('usage.spend_desc_agents', 'Agents: which agents drive the usage, and the models behind them.'),
        sources: t('usage.spend_desc_sources', 'Sources: where in the product the usage came from.'),
        services: t('usage.spend_desc_services', 'Other services: AI services billed outside the model table.'),
    };
    // A customer view abstracts models to tiers: it never lists them.
    const active: SpendSub = isCustomerView && sub === 'models' ? 'people' : sub;
    const reports = SPEND_REPORTS[active];
    return (
        <GroupedScroll refresh={refresh}>
            {warn === 'none' ? null : (
                <Banner tone={warn === 'red' ? 'error' : 'warning'}>
                    <Text variant="body" weight="semibold">{t('usage.overview.spend_over_budget', 'Spend over budget')}</Text>
                    <Text variant="caption">
                        {t('usage.overview.spend_over_budget_msg', '{cost} spent this period — threshold {threshold}.', {
                            cost: fMoney(totals.cost, currency),
                            threshold: fMoney(OVERVIEW_COST_ALERT, currency),
                        })}
                    </Text>
                </Banner>
            )}
            <SpendHero
                totals={totals}
                timeline={timeline}
                plan={plan}
                range={range}
                currency={currency}
                showTokens={showTokens}
                deltaPct={summary ? pctChange(summary.spend.cost, summary.prev?.cost) : null}
            />
            <SubTabs
                value={active}
                onChange={setSub}
                label={t('usage.spend_views', 'Spend views')}
                description={descriptions[active]}
                testID="spend-sub"
                options={SPEND_SUBS.filter((id) => !(isCustomerView && id === 'models')).map((id) => ({ value: id, label: labels[id] }))}
            />
            <Report report={reports.main} range={range} rank />
            {reports.more.map((report) => (
                <Report key={report} report={report} range={range} rank={false} />
            ))}
            <NoteRow>
                <Text variant="caption" tone="tertiary">
                    {t('usage.spend_footnote', 'Costs are estimates at list price. Self-hosted models are priced at zero; a model without a name on the call cannot be priced and is listed as "unknown".')}
                </Text>
            </NoteRow>
        </GroupedScroll>
    );
}
