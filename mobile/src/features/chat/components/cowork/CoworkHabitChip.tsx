/**
 * "You ask this every Monday. Make this an assignment?": under the answer of a turn Cowork noticed the person
 * repeats. "Make this an assignment" opens Cowork with the message as its brief; nothing is created until the
 * person confirms there. "Not now" hides it; it shows once per turn.
 */

import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { coworkOfferHref, weekdayWords } from '@/features/chat/model/coworkOffer';
import { Icon, Text } from '@/shared/ui';

const makeStyles = (theme: Theme) => ({
    card: {
        marginHorizontal: theme.spacing.lg,
        marginBottom: theme.spacing.sm,
        padding: theme.spacing.md,
        gap: theme.spacing.sm,
        borderRadius: theme.radii.lg,
        borderWidth: 1,
        borderColor: theme.colors.borderDefault,
        backgroundColor: theme.colors.bgSecondary,
    },
    ask: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.sm },
    words: { flex: 1 },
    actions: { flexDirection: 'row' as const, gap: theme.spacing.lg },
    action: { minHeight: 44, justifyContent: 'center' as const },
});

export function CoworkHabitChip({ weekday, brief }: { weekday: number; brief: string }) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const styles = useThemedStyles(makeStyles);
    const [hidden, setHidden] = useState(false);
    if (hidden || !brief.trim()) return null;
    const [dayKey, dayEn] = weekdayWords(weekday);
    return (
        <View style={styles.card} accessibilityRole="summary">
            <View style={styles.ask}>
                <Icon name="Repeat" size={16} color={theme.colors.textSecondary} />
                <Text variant="caption" style={styles.words}>
                    {t('assignments.offer.weekly', 'You ask this every {day}. Make this an assignment?', { day: t(dayKey, dayEn) })}
                </Text>
            </View>
            <View style={styles.actions}>
                <Pressable
                    accessibilityRole="button"
                    style={styles.action}
                    onPress={() => {
                        setHidden(true);
                        router.push(coworkOfferHref(brief, weekday));
                    }}
                >
                    <Text variant="caption" tone="accent" weight="medium">
                        {t('assignments.offer.make', 'Make this an assignment')}
                    </Text>
                </Pressable>
                <Pressable accessibilityRole="button" style={styles.action} onPress={() => setHidden(true)}>
                    <Text variant="caption" tone="secondary">
                        {t('cowork_panels.chip.not_now', 'Not now')}
                    </Text>
                </Pressable>
            </View>
        </View>
    );
}
