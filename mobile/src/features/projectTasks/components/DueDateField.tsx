/**
 * When a task is due, without a calendar grid (the app has no date picker):
 * the answers people give most (today, tomorrow, in a week), a day earlier or
 * later from there, and no date at all. The value is a `YYYY-MM-DD` key, the
 * shape the server stores, so no time zone moves it.
 */

import React from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Chip, Icon, IconButton, Text } from '@/shared/ui';

import { dueText } from './TaskRow';
import { addDays, todayKey } from '../model/taskText';

export function DueDateField({ value, onChange, disabled }: { value: string | null; onChange: (next: string | null) => void; disabled?: boolean }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const today = todayKey();
    const presets = [
        { key: 'today', label: t('project_frame.my_tasks.due_today', 'Today'), day: today },
        { key: 'tomorrow', label: t('mobile.project_tasks.due_tomorrow', 'Tomorrow'), day: addDays(today, 1) },
        { key: 'week', label: t('mobile.project_tasks.due_in_a_week', 'In a week'), day: addDays(today, 7) },
    ];
    return (
        <View style={styles.stack}>
            <Text variant="label" tone="secondary">
                {t('project_tasks.due_label', 'Due date')}
            </Text>
            <View style={styles.row}>
                <IconButton
                    icon={<Icon name="Minus" size={20} color={theme.colors.textSecondary} />}
                    accessibilityLabel={t('mobile.project_tasks.day_earlier', 'A day earlier')}
                    onPress={() => onChange(addDays(value ?? today, -1))}
                    disabled={disabled}
                />
                <Text variant="subheading" style={styles.value} accessibilityLiveRegion="polite">
                    {value ? dueText(value) : t('project_frame.my_tasks.due_none', 'No due date')}
                </Text>
                <IconButton
                    icon={<Icon name="Plus" size={20} color={theme.colors.textSecondary} />}
                    accessibilityLabel={t('mobile.project_tasks.day_later', 'A day later')}
                    onPress={() => onChange(addDays(value ?? today, 1))}
                    disabled={disabled}
                />
            </View>
            <View style={[styles.row, styles.chips]}>
                {presets.map((p) => (
                    <Chip key={p.key} label={p.label} selected={value === p.day} onPress={() => onChange(p.day)} disabled={disabled} />
                ))}
                <Chip label={t('project_frame.my_tasks.due_none', 'No due date')} selected={value === null} onPress={() => onChange(null)} disabled={disabled} />
            </View>
        </View>
    );
}

const makeStyles = (theme: Theme) => ({
    stack: { gap: theme.spacing.sm } satisfies ViewStyle,
    row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' } satisfies ViewStyle,
    chips: { gap: theme.spacing.sm } satisfies ViewStyle,
    value: { flex: 1, textAlign: 'center' as const },
});
