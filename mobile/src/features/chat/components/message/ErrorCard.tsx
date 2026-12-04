/**
 * An answer that failed, as the web's error card draws it. A fault says
 * "Bee could not answer" and offers "Try again"; what the server sent (a
 * provider name, a status code) stays behind "Details". A usage or subscription
 * limit is amber, not red: the server's sentence is already written for people
 * and retrying will not help. A turn that stopped after some of its actions ran
 * says how far it got and offers no retry. Each can be reported to the
 * administrator.
 */

import React, { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { errorCardKind, type ErrorCardKind } from '@/features/chat/model/errorCard';
import { errorKindOf } from '@/features/chat/model/errorKind';
import { nOf } from '@/shared/lib/plural';
import { Icon, Text, tint } from '@/shared/ui';

import { ReportProblemSheet } from './ReportProblemSheet';

const makeStyles = (theme: Theme) => ({
    card: {
        flexDirection: 'row' as const,
        gap: theme.spacing.md,
        padding: theme.spacing.md,
        borderRadius: theme.radii.lg,
        borderWidth: 1,
    },
    fault: { backgroundColor: tint(theme.colors.error, 12), borderColor: tint(theme.colors.error, 45) },
    limit: { backgroundColor: tint(theme.colors.warning, 12), borderColor: tint(theme.colors.warning, 45) },
    body: { flex: 1, gap: theme.spacing.xs },
    link: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: 32 },
    actions: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, columnGap: theme.spacing.lg },
    retry: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6, minHeight: 32, marginTop: theme.spacing.xs },
});

type Translate = ReturnType<typeof useTranslation>;

function titleOf(kind: ErrorCardKind, error: string, completedTools: number, t: Translate): string {
    if (kind === 'afterActions') {
        return nOf(t, 'chat.msg.stopped_after_actions', completedTools, ['Stopped after 1 action', 'Stopped after {count} actions']);
    }
    if (kind === 'account') {
        const heading = errorKindOf(error);
        return t(heading.i18nKey, heading.en);
    }
    return t('trust_ui.chat_error.title', 'Bee could not answer');
}

function bodyOf(kind: ErrorCardKind, error: string, t: Translate): string {
    if (kind === 'account') return error;
    if (kind === 'afterActions') {
        return t('trust_ui.chat_error.after_actions_body', 'The steps above were carried out. Bee stopped before it could finish.');
    }
    return t('trust_ui.chat_error.service_body', 'Something went wrong on our side while Bee was answering. This is not caused by your question.');
}

function ActionLink({ icon, label, onPress }: { icon: 'RefreshCw' | 'Send'; label: string; onPress: () => void }) {
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    return (
        <Pressable onPress={onPress} accessibilityRole="button" style={styles.link}>
            <Icon name={icon} size={14} color={theme.colors.accentText} />
            <Text variant="caption" tone="accent">
                {label}
            </Text>
        </Pressable>
    );
}

export function ErrorCard({ error, completedTools = 0, onRetry }: { error: string; completedTools?: number; onRetry?: () => void }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const [details, setDetails] = useState(false);
    const [reporting, setReporting] = useState(false);
    const kind = errorCardKind(error, completedTools);
    const account = kind === 'account';
    const tone = account ? 'warning' : 'error';

    return (
        <View style={[styles.card, account ? styles.limit : styles.fault]} accessibilityRole="alert">
            <Icon name={account ? 'TriangleAlert' : 'CircleX'} size={18} color={theme.colors[tone]} />
            <View style={styles.body}>
                <Text variant="body" tone={tone} weight="semibold">
                    {titleOf(kind, error, completedTools, t)}
                </Text>
                <Text variant="caption" tone={tone} selectable>
                    {bodyOf(kind, error, t)}
                </Text>
                <View style={styles.actions}>
                    {kind === 'service' && onRetry ? (
                        <ActionLink icon="RefreshCw" label={t('trust_ui.chat_error.try_again', 'Try again')} onPress={onRetry} />
                    ) : null}
                    <ActionLink icon="Send" label={t('trust_ui.chat_error.report', 'Report to my administrator')} onPress={() => setReporting(true)} />
                </View>
                {account ? null : (
                    <Pressable onPress={() => setDetails((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: details }}>
                        <Text variant="caption" tone="tertiary">
                            {t('trust_ui.chat_error.details', 'Details')}
                        </Text>
                    </Pressable>
                )}
                {details && !account ? (
                    <Text variant="caption" tone="tertiary" selectable>
                        {error}
                    </Text>
                ) : null}
            </View>
            <ReportProblemSheet visible={reporting} onClose={() => setReporting(false)} />
        </View>
    );
}
