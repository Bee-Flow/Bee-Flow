/**
 * The headline of the Adoption tab (the web's AdoptionHero): the share of
 * members who used AI in the period with its change against the previous
 * period, the member split as one bar with a legend, and three facts
 * (members, makers, AI spend).
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Group, ListRow, Text } from '@/shared/ui';

import { DeltaBadge } from './DeltaBadge';
import { SegmentBar, type Segment } from './SegmentBar';
import type { AdoptionSummary } from '../model/adoptionTypes';
import { fInt, fMoney, sharePct } from '../model/format';

/** The member split for the bar and its legend; seen, dormant and never exist only for a relative period. */
function statusSegments(m: AdoptionSummary['members'], colors: { active: string; seen: string; dormant: string; never: string }, t: TranslateFn): Segment[] {
    const segs: Segment[] = [{ label: t('adoption.hero_seg_active', 'AI-active'), value: m.aiActive, color: colors.active }];
    if (m.seenOnly != null) segs.push({ label: t('adoption.hero_seg_seen', 'Signed in only'), value: m.seenOnly, color: colors.seen });
    if (m.dormant != null) segs.push({ label: t('adoption.hero_seg_dormant', 'Dormant > 30 d'), value: m.dormant, color: colors.dormant });
    if (m.never != null) segs.push({ label: t('adoption.hero_seg_never', 'Never signed in'), value: m.never, color: colors.never });
    return segs;
}

function spendLine(s: AdoptionSummary, currency: string, showCalls: boolean, t: TranslateFn): string {
    const costDelta = s.prev && s.prev.cost > 0 ? Math.round(((s.spend.cost - s.prev.cost) / s.prev.cost) * 100) : null;
    return [
        costDelta != null ? t('adoption.hero_spend_delta', '{delta} vs previous period', { delta: `${costDelta > 0 ? '+' : ''}${costDelta}%` }) : null,
        t('adoption.hero_spend_per', '{cost} per active member', { cost: fMoney(s.spend.perActiveMember, currency) }),
        showCalls && s.spend.calls != null ? t('adoption.hero_spend_calls', '{n} calls', { n: fInt(s.spend.calls) }) : null,
    ].filter(Boolean).join(' · ');
}

export function AdoptionHero({ summary: s, currency, showCalls }: { summary: AdoptionSummary; currency: string; showCalls: boolean }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const delta = s.prev ? Math.round(s.adoptionRate - s.prev.adoptionRate) : null;
    const segments = statusSegments(
        s.members,
        { active: theme.colors.accentPrimary, seen: theme.colors.textMuted, dormant: theme.colors.warning, never: theme.colors.borderDefault },
        t,
    );
    const eyebrow = s.days != null
        ? t('adoption.hero_eyebrow_days', 'AI-active members · last {n} days', { n: s.days })
        : t('adoption.hero_eyebrow', 'AI-active members · this period');
    const seats = s.members.seatsMax != null
        ? t('adoption.hero_members_sub', '+{n} joined · {max} seats licensed', { n: fInt(s.members.newInPeriod), max: fInt(s.members.seatsMax) })
        : t('adoption.hero_members_sub_nomax', '+{n} joined this period', { n: fInt(s.members.newInPeriod) });
    return (
        <>
            <Group>
                <View style={styles.hero} testID="adoption-hero">
                    <Text variant="label" tone="tertiary">{eyebrow.toUpperCase()}</Text>
                    <View style={styles.value}>
                        <Text variant="title">{`${Math.round(s.adoptionRate)}%`}</Text>
                        <DeltaBadge delta={delta} unit="pts" />
                    </View>
                    <Text variant="caption" tone="secondary">
                        {t('adoption.hero_subline', '{active} of {total} members used AI', { active: fInt(s.members.aiActive), total: fInt(s.members.total) })}
                    </Text>
                    <SegmentBar segments={segments} height={12} />
                    <Text variant="caption" tone="secondary">{segments.map((seg) => `${seg.label} ${fInt(seg.value)}`).join(' · ')}</Text>
                    {s.members.seenOnly == null ? (
                        <Text variant="caption" tone="tertiary">{t('adoption.hero_dormant_absolute', 'Needs a relative period (7, 30 or 90 days)')}</Text>
                    ) : null}
                </View>
            </Group>
            <Group>
                <ListRow title={t('adoption.hero_members', 'Members')} subtitle={seats} meta={fInt(s.members.total)} wrapTitle />
                <ListRow
                    title={t('adoption.hero_makers', 'Makers')}
                    subtitle={t('adoption.hero_makers_sub', '{pct}% of members · {n} new this period', { pct: sharePct(s.makers.total, s.members.total), n: fInt(s.makers.newInPeriod) })}
                    meta={fInt(s.makers.total)}
                    wrapTitle
                />
                <ListRow title={t('adoption.hero_spend', 'AI spend')} subtitle={spendLine(s, currency, showCalls, t)} meta={fMoney(s.spend.cost, currency)} wrapTitle />
            </Group>
        </>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        hero: { gap: theme.spacing.sm, padding: theme.spacing.lg },
        value: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
    });
