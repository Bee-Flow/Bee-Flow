/** The list of spend per area (the web's AreasList / Adoption "Where the AI goes"), each row a swatch, a bar, the cost and its share. */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Group, NoteRow, ProgressBar, Text } from '@/shared/ui';

import type { AdoptionArea } from '../model/adoptionTypes';
import { areaLabel, areaRowSub, areaSlot, foldAreas, type AreaRow } from '../model/areas';
import { fInt, fMoney, sharePct } from '../model/format';

export function areaColor(id: string, chart: readonly string[], neutral: string): string {
    const slot = areaSlot(id);
    return slot === null ? neutral : (chart[slot] ?? neutral);
}

function Row({ row, total, max, currency, showCalls }: { row: AreaRow; total: number; max: number; currency: string; showCalls: boolean }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const color = areaColor(row.id, theme.chart, theme.colors.textTertiary);
    const label = areaLabel(row.id, t);
    const swatchStyle = [styles.swatch, { backgroundColor: color }];
    return (
        <View style={styles.row} testID={`area-${row.id}`}>
            <View style={styles.line}>
                <View style={swatchStyle} />
                <View style={styles.name}>
                    <Text variant="body" numberOfLines={1}>{label}</Text>
                    <Text variant="caption" tone="tertiary" numberOfLines={1}>{areaRowSub(row, showCalls, t, fInt)}</Text>
                </View>
                <Text variant="body" weight="semibold">{fMoney(row.cost, currency)}</Text>
                <Text variant="caption" tone="tertiary" style={styles.share}>{`${sharePct(row.cost, total)}%`}</Text>
            </View>
            <ProgressBar fraction={max > 0 ? Math.max(0.02, row.cost / max) : 0} label={label} tint={color} />
        </View>
    );
}

/** The caption of the list: the total, and the calls when the caller may see them. */
export function areasCaption(rows: readonly AreaRow[], currency: string, showCalls: boolean, t: ReturnType<typeof useTranslation>): string {
    const total = rows.reduce((s, r) => s + r.cost, 0);
    const calls = rows.reduce<number | null>((s, r) => (r.calls == null ? s : (s ?? 0) + r.calls), null);
    return showCalls && calls != null
        ? t('adoption.areas_share_calls', 'share of {cost} · {n} calls', { cost: fMoney(total, currency), n: fInt(calls) })
        : t('adoption.areas_share', 'share of {cost}', { cost: fMoney(total, currency) });
}

export function AreaRows({ areas, currency, showCalls }: { areas: readonly AdoptionArea[]; currency: string; showCalls: boolean }) {
    const t = useTranslation();
    const rows = foldAreas(areas);
    const total = rows.reduce((s, r) => s + r.cost, 0);
    const max = rows.reduce((m, r) => Math.max(m, r.cost), 0);
    return (
        <Group title={t('adoption.areas_title', 'Where the AI goes')} footer={areasCaption(rows, currency, showCalls, t)}>
            {rows.length === 0 ? (
                <NoteRow>
                    <Text variant="caption" tone="tertiary">{t('adoption.areas_empty', 'No AI usage recorded in this period.')}</Text>
                </NoteRow>
            ) : null}
            {rows.map((row) => (
                <Row key={row.id} row={row} total={total} max={max} currency={currency} showCalls={showCalls} />
            ))}
        </Group>
    );
}


const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        row: { gap: theme.spacing.xs, paddingHorizontal: theme.spacing.lg, paddingVertical: theme.spacing.sm },
        line: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
        swatch: { width: 10, height: 10, borderRadius: 3 },
        name: { flex: 1 },
        share: { width: 38, textAlign: 'right' },
    });
