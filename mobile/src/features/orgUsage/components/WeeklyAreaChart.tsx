/** AI spend per completed ISO week (the web's weekly chart; the phone draws each week's total, the areas are in the list beside it). */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { BarChart, Group } from '@/shared/ui';

import type { AdoptionWeek } from '../model/adoptionTypes';
import { fMoney } from '../model/format';

/** "W 41" from "2026-W41", with "partial" for the current week. */
export function weekLabel(week: string, complete: boolean, t: ReturnType<typeof useTranslation>): string {
    const n = String(week).split('-W')[1] || week;
    const base = t('adoption.areas_week', 'W {n}', { n: Number(n) || n });
    return complete ? base : t('adoption.areas_week_partial', '{week} · partial', { week: base });
}

export function WeeklyAreaChart({ weeks, currency }: { weeks: readonly AdoptionWeek[]; currency: string }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const columns = weeks.map((w) => ({ label: weekLabel(w.week, w.complete, t), value: w.total }));
    const total = weeks.reduce((s, w) => s + w.total, 0);
    return (
        <Group title={t('adoption.areas_weekly_title', 'AI spend per week, by area')}>
            <View style={styles.chart}>
                <BarChart
                    columns={columns}
                    tint={theme.chart[0]}
                    summary={t('mobile.orgUsage.weekly_summary', 'Per week, {total} in total', { total: fMoney(total, currency) })}
                />
            </View>
        </Group>
    );
}

const makeStyles = (theme: Theme) => StyleSheet.create({ chart: { gap: theme.spacing.sm, padding: theme.spacing.lg } });
