/**
 * The four key figures of the Overview (the web's KpiRow): AI spend, the share
 * of AI-active members, AI calls and dormant seats. The adoption figures exist
 * only with `advanced_usage_monitoring`; without them those tiles are left out.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { compactNumber } from '@/features/usage';
import { Group } from '@/shared/ui';

import { DeltaBadge } from './DeltaBadge';
import { KpiTile } from './KpiTile';
import { SegmentBar } from './SegmentBar';
import type { AdoptionSummary } from '../model/adoptionTypes';
import { fInt, fMoney, pctChange, perDay, sharePct } from '../model/format';
import type { ReportTabId } from '../model/tabs';
import type { TimelinePoint, UsageTotals } from '../model/types';

export interface KpiProps {
    totals: UsageTotals;
    timeline: readonly TimelinePoint[];
    summary: AdoptionSummary | null;
    showTokens: boolean;
    currency: string;
    days: number | null;
    onOpenTab: (tab: ReportTabId, sub?: string) => void;
}

function SpendTile({ totals, timeline, summary, currency, days, onOpenTab }: KpiProps) {
    const t = useTranslation();
    const parts = [
        totals.customerView ? null : t('usage.ov_in_cost', 'In {cost}', { cost: fMoney(totals.inputCost, currency) }),
        totals.customerView ? null : t('usage.ov_out_cost', 'Out {cost}', { cost: fMoney(totals.outputCost, currency) }),
        t('usage.ov_cost_per_day', '{cost} per day', { cost: fMoney(perDay(totals.cost, days, timeline), currency) }),
    ].filter(Boolean);
    return (
        <KpiTile
            testID="kpi-spend"
            label={t('usage.ov_tile_spend', 'AI spend')}
            value={fMoney(totals.cost, currency)}
            delta={summary ? <DeltaBadge delta={pctChange(summary.spend.cost, summary.prev?.cost)} unit="pct" goodWhenDown /> : null}
            secondary={parts.join(' · ')}
            moreLabel={t('usage.ov_open_spend', 'Open Spend')}
            onMore={summary ? () => onOpenTab('spend') : undefined}
        />
    );
}

function MembersTile({ summary, onOpenTab }: KpiProps) {
    const t = useTranslation();
    const theme = useTheme();
    if (!summary) return null;
    const m = summary.members;
    const makers = summary.makers.total === 1
        ? t('usage.ov_maker_one', '1 maker')
        : t('usage.ov_makers', '{n} makers', { n: fInt(summary.makers.total) });
    return (
        <KpiTile
            testID="kpi-members"
            label={t('usage.ov_tile_active', 'AI-active members')}
            value={`${Math.round(summary.adoptionRate)}%`}
            delta={<DeltaBadge delta={summary.prev ? summary.adoptionRate - summary.prev.adoptionRate : null} unit="pts" />}
            secondary={`${t('usage.ov_members_used', '{used} of {total} members used AI', { used: fInt(m.aiActive), total: fInt(m.total) })} · ${makers}`}
            moreLabel={t('usage.ov_open_adoption', 'Open Adoption')}
            onMore={() => onOpenTab('adoption')}
        >
            <SegmentBar
                segments={[
                    { value: m.aiActive, color: theme.colors.textPrimary, label: t('usage.ov_seg_active', 'AI-active') },
                    { value: Math.max(0, m.total - m.aiActive), color: theme.colors.borderDefault, label: t('usage.ov_seg_rest', 'Not active') },
                ]}
            />
        </KpiTile>
    );
}

function CallsTile({ totals, timeline, showTokens, days, onOpenTab }: KpiProps) {
    const t = useTranslation();
    if (totals.customerView || totals.calls === null) return null;
    const parts = [
        showTokens && totals.tokens !== null ? t('usage.ov_tokens', '{n} tokens', { n: compactNumber(totals.tokens) }) : null,
        t('usage.ov_calls_per_day', '{n} calls per day', { n: perDay(totals.calls, days, timeline).toFixed(1) }),
    ].filter(Boolean);
    return (
        <KpiTile
            testID="kpi-calls"
            label={t('usage.ov_tile_calls', 'AI calls')}
            value={fInt(totals.calls)}
            secondary={parts.join(' · ')}
            moreLabel={t('usage.ov_open_spend', 'Open Spend')}
            onMore={() => onOpenTab('spend')}
        />
    );
}

function DormantTile({ summary, onOpenTab }: KpiProps) {
    const t = useTranslation();
    if (!summary) return null;
    const dormant = summary.members.dormant;
    return (
        <KpiTile
            testID="kpi-dormant"
            label={t('usage.ov_tile_dormant', 'Dormant seats')}
            value={dormant == null ? '—' : fInt(dormant)}
            secondary={
                dormant == null
                    ? t('usage.ov_dormant_unknown', 'Needs a relative period (7, 30 or 90 days)')
                    : t('usage.ov_dormant_secondary', 'No sign-in for 30+ days · {pct}% of seats', { pct: sharePct(dormant, summary.members.total) })
            }
            moreLabel={t('usage.ov_see_who', 'See who')}
            onMore={() => onOpenTab('adoption', 'people')}
        />
    );
}

export function OverviewKpis(props: KpiProps) {
    const t = useTranslation();
    return (
        <Group title={t('usage.ov_key_figures', 'Key figures')}>
            <SpendTile {...props} />
            <MembersTile {...props} />
            <CallsTile {...props} />
            <DormantTile {...props} />
        </Group>
    );
}
