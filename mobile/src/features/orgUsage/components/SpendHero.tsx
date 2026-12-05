/**
 * The headline of the Spend tab (the web's SpendHero): the period's estimated
 * cost with its change against the previous period, the input / output /
 * Azure split, the facts (per day, calls, tokens), the monthly budget bar and
 * the cost per period.
 */

import { useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, useTheme, type Theme } from '@/core/theme/ThemeProvider';
import { compactNumber } from '@/features/usage';
import { Button, Group, ProgressBar, Text } from '@/shared/ui';

import { DeltaBadge } from './DeltaBadge';
import { UsageTotalsGroup } from './UsageTotalsGroup';
import type { SpendPlan } from '../api/adoptionEndpoints';
import { fInt, fMoney, formatDateRange, perDay } from '../model/format';
import { deriveRangeParams, type RangePreset } from '../model/range';
import { budgetPct, budgetTone } from '../model/spend';
import type { TimelinePoint, UsageTotals } from '../model/types';

interface HeroProps {
    totals: UsageTotals;
    timeline: TimelinePoint[];
    plan: SpendPlan | null;
    range: RangePreset;
    currency: string;
    showTokens: boolean;
    /** The change of the spend against the previous period, in percent; null when unknown. */
    deltaPct: number | null;
}

function BudgetLine({ plan, currency }: { plan: SpendPlan | null; currency: string }) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const styles = useThemedStyles(makeStyles);
    const cap = plan?.maxCostPerMonth && plan.maxCostPerMonth > 0 ? plan.maxCostPerMonth : null;
    const used = plan?.usedCost ?? 0;
    const pct = budgetPct(used, cap);
    const tone = budgetTone(pct);
    const tint = tone === 'error' ? theme.colors.error : tone === 'warning' ? theme.colors.warning : theme.colors.success;
    return (
        <View style={styles.budget}>
            <View style={styles.split}>
                <Text variant="caption" tone="tertiary">{t('usage.spend_budget', 'Monthly budget')}</Text>
                <Text variant="caption" tone="tertiary">
                    {cap === null
                        ? t('usage.spend_budget_none', 'none set')
                        : t('usage.spend_budget_of', '{used} of {cap}', { used: fMoney(used, currency), cap: fMoney(cap, currency) })}
                </Text>
            </View>
            {cap === null ? null : <ProgressBar fraction={pct / 100} label={t('usage.spend_budget', 'Monthly budget')} tint={tint} />}
            {cap === null ? (
                <Button
                    label={t('usage.spend_budget_link', 'Set a budget per member or group')}
                    variant="ghost"
                    size="sm"
                    onPress={() => router.push('/org/people')}
                    testID="budget-link"
                />
            ) : null}
        </View>
    );
}

export function SpendHero({ totals, timeline, plan, range, currency, showTokens, deltaPct }: HeroProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const params = deriveRangeParams(range);
    const rangeLabel = formatDateRange(params.startDate, params.endDate);
    const facts = [
        t('usage.ov_cost_per_day', '{cost} per day', { cost: fMoney(perDay(totals.cost, params.days, timeline), currency) }),
        showTokens && totals.calls !== null ? t('usage.spend_n_calls', '{n} calls', { n: fInt(totals.calls) }) : null,
        showTokens && totals.tokens !== null ? t('usage.ov_tokens', '{n} tokens', { n: compactNumber(totals.tokens) }) : null,
    ].filter(Boolean).join(' · ');
    return (
        <>
            <Group>
                <View style={styles.hero} testID="spend-hero">
                    <Text variant="label" tone="tertiary">
                        {(rangeLabel
                            ? t('usage.spend_hero_label_range', 'Estimated AI cost · {range}', { range: rangeLabel })
                            : t('usage.spend_hero_label', 'Estimated AI cost')).toUpperCase()}
                    </Text>
                    <View style={styles.value}>
                        <Text variant="title">{fMoney(totals.cost, currency)}</Text>
                        <DeltaBadge delta={deltaPct} unit="pct" goodWhenDown />
                        {deltaPct !== null ? <Text variant="caption" tone="tertiary">{t('usage.spend_vs_previous', 'vs previous period')}</Text> : null}
                    </View>
                    {totals.customerView ? null : (
                        <Text variant="caption" tone="secondary">
                            {[
                                t('usage.spend_input_cost', 'Input {cost}', { cost: fMoney(totals.inputCost, currency) }),
                                t('usage.spend_output_cost', 'Output {cost}', { cost: fMoney(totals.outputCost, currency) }),
                                totals.azureCost > 0 ? t('usage.spend_azure_cost', 'Azure services {cost}', { cost: fMoney(totals.azureCost, currency) }) : null,
                            ].filter(Boolean).join(' · ')}
                        </Text>
                    )}
                    <Text variant="caption" tone="tertiary">{facts}</Text>
                    <BudgetLine plan={plan} currency={currency} />
                </View>
            </Group>
            <UsageTotalsGroup totals={totals} timeline={timeline} currency={currency} />
        </>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        hero: { gap: theme.spacing.sm, padding: theme.spacing.lg },
        value: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: theme.spacing.sm },
        budget: { gap: theme.spacing.xs, paddingTop: theme.spacing.sm },
        split: { flexDirection: 'row', justifyContent: 'space-between' },
    });
