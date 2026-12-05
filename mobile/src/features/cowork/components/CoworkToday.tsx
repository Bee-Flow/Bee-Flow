/**
 * Cowork's day on the hub: the organisation's budget notice from 80%, then "Today" with what ran and what is still to
 * come (each opens its task) and what Cowork cost in AI this month. Nothing shows while there is nothing to say.
 */

import { useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useLocale, useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Card, ListRow, Section, Text } from '@/shared/ui';

import { useCoworkHome } from '../hooks/home';
import { budgetNotice, clockTime, costLine, homeHasNews, todayWord, type TodayEntry } from '../model/home';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.md },
        notice: { borderWidth: 1 },
        warning: { borderColor: theme.colors.warningInk },
        error: { borderColor: theme.colors.error },
    });

function TodayRow({ entry, locale }: { entry: TodayEntry; locale: string }) {
    const t = useTranslation();
    const router = useRouter();
    return (
        <ListRow
            title={entry.title}
            subtitle={todayWord(entry, t)}
            meta={clockTime(entry.at, locale) ?? undefined}
            onPress={() => router.push(`/cowork/${encodeURIComponent(entry.itemId)}`)}
            testID={`cowork-today-${entry.kind}-${entry.itemId}`}
        />
    );
}

export function CoworkToday() {
    const t = useTranslation();
    const { locale } = useLocale();
    const styles = useThemedStyles(makeStyles);
    const home = useCoworkHome().data;
    if (!home || !homeHasNews(home)) return null;
    const notice = budgetNotice(home.budgetPercent, t, locale);
    const cost = costLine(home.cost, t, locale);
    return (
        <View style={styles.root}>
            {notice ? (
                <Card style={[styles.notice, styles[notice.tone]]} testID="cowork-budget-notice">
                    <Text variant="body" accessibilityRole="alert">
                        {notice.text}
                    </Text>
                </Card>
            ) : null}
            {home.today.length > 0 || cost ? (
                <Section title={t('cowork.today.heading', 'Today')} subtitle={cost ?? undefined}>
                    {home.today.map((entry) => (
                        <TodayRow key={`${entry.kind}:${entry.itemId}:${entry.runId ?? entry.at ?? ''}`} entry={entry} locale={locale} />
                    ))}
                </Section>
            ) : null}
        </View>
    );
}
