/** The cost per period as bars (the web's CostPerDayChart). */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { BarChart, Group } from '@/shared/ui';

import { fMoney } from '../model/format';
import { periodLabel } from '../model/report';
import type { TimelinePoint, UsageTotals } from '../model/types';

export function UsageTotalsGroup({ totals, timeline, currency }: { totals: UsageTotals; timeline: TimelinePoint[]; currency: string }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const columns = timeline.map((p) => ({ label: periodLabel(p.period), value: p.cost }));
    return (
        <Group title={t('usage.spend_cost_per_day', 'Cost per day')}>
            <View style={styles.chart}>
                <BarChart
                    columns={columns}
                    tint={theme.chart[0]}
                    summary={t('mobile.orgUsage.chart_summary', 'Cost per period, {total} in total', { total: fMoney(totals.cost, currency) })}
                />
            </View>
        </Group>
    );
}

const makeStyles = (theme: Theme) => StyleSheet.create({ chart: { padding: theme.spacing.lg } });
