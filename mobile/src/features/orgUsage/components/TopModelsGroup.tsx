/** The five models that cost most, each with a bar against the largest (the web's TopModels). */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { shortModel } from '@/features/usage';
import { Group, NavRow, NoteRow, ProgressBar, Text } from '@/shared/ui';

import { fInt, fMoney, isUnknownModel } from '../model/format';
import type { BreakdownRow } from '../model/types';

const TOP = 5;

export function TopModelsGroup({ models, currency, onOpenSpend }: { models: readonly BreakdownRow[]; currency: string; onOpenSpend: () => void }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const top = [...models].sort((a, b) => b.cost - a.cost).slice(0, TOP);
    const max = top.reduce((m, r) => Math.max(m, r.cost), 0);
    return (
        <Group title={t('usage.ov_top_models', 'Top models by cost')}>
            {top.length === 0 ? (
                <NoteRow>
                    <Text variant="caption" tone="tertiary">{t('usage.no_model_data', 'No model data')}</Text>
                </NoteRow>
            ) : null}
            {top.map((m) => {
                const unknown = isUnknownModel(m.model);
                const name = unknown ? t('usage.ov_unknown_model', 'unknown') : shortModel(m.model);
                return (
                    <View key={m.key} style={styles.row}>
                        <View style={styles.line}>
                            <Text variant="body" tone={unknown ? 'tertiary' : 'primary'} numberOfLines={1} style={styles.name}>{name}</Text>
                            {m.calls !== null ? <Text variant="caption" tone="tertiary">{fInt(m.calls)}</Text> : null}
                            <Text variant="body" weight="semibold">{fMoney(m.cost, currency)}</Text>
                        </View>
                        {unknown ? (
                            <Text variant="caption" tone="tertiary">{t('usage.ov_unknown_note', 'no model name on the call')}</Text>
                        ) : (
                            <ProgressBar fraction={max > 0 ? m.cost / max : 0} label={name} tint={theme.chart[0]} />
                        )}
                    </View>
                );
            })}
            <NavRow
                label={t('usage.ov_all_models', 'All {n} models in Spend', { n: models.length })}
                onPress={onOpenSpend}
                testID="all-models"
            />
        </Group>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        row: { gap: theme.spacing.xs, paddingHorizontal: theme.spacing.lg, paddingVertical: theme.spacing.sm },
        line: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm },
        name: { flex: 1 },
    });
