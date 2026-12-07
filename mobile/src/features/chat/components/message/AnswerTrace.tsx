/**
 * "How I got this answer" (the web's HowIGotThisAnswer.tsx): one line under a
 * finished answer with its tally — the actions the AI took, sources, the tier
 * Auto picked, what the shield replaced — that opens the details: the actions
 * themselves, the privacy protection, the steps the server went through with
 * their durations, and the sources.
 *
 * The actions are here only when they are handed over (`withSteps`, from
 * stepsPlacement.ts): once the answer is finished they move in from the
 * activity card above it, so they are told once. A change that was not made
 * stands on the line as well, with the first one in words, and a search that
 * never worked is said there calmly.
 *
 * The steps are this app's addition. The web keeps its phase trail for the
 * builder's trace panel; a phone has no side panel, and "why did that take
 * twelve seconds" is the question this sheet is for.
 */

import React, { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { PrivacySheet } from '@/features/chat/components/privacy/PrivacySheet';
import { useTranscriptActions } from '@/features/chat/hooks/transcriptActions';
import { problemLabels } from '@/features/chat/mirror/activityModel';
import { activityOf } from '@/features/chat/model/activity';
import { hasAnswerTrace } from '@/features/chat/model/answer';
import { traceSummary } from '@/features/chat/model/answerTrace';
import type { ChatMessage } from '@/features/chat/model/types';
import { Icon, Text } from '@/shared/ui';

import { AnswerTraceSheet } from './AnswerTraceSheet';

const makeStyles = (theme: Theme) => ({
    line: {
        flexDirection: 'row' as const,
        flexWrap: 'wrap' as const,
        alignItems: 'center' as const,
        gap: theme.spacing[1.5],
        minHeight: 40,
        marginTop: theme.spacing.md,
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.sm,
        borderRadius: theme.radii.md,
        borderWidth: 1,
        borderColor: theme.colors.borderSubtle,
    },
    pill: { paddingHorizontal: theme.spacing[1.5], paddingVertical: theme.spacing.xxs, borderRadius: theme.radii.pill, backgroundColor: theme.colors.bgTertiary },
    grow: { flexGrow: 1 },
});

export function AnswerTrace({ message, withSteps = false }: { message: ChatMessage; withSteps?: boolean }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const { showSources, tiers } = useTranscriptActions();
    const [open, setOpen] = useState<'trace' | 'privacy' | null>(null);
    if (message.streaming || !message.content || !hasAnswerTrace({ ...message, sources: showSources ? message.sources : undefined })) {
        return null;
    }

    const activity = withSteps ? activityOf(message, t) : null;
    const pills = traceSummary(message, { showSources: showSources === true, tiers, t, actions: activity?.tools.length ?? 0 });
    const problems = activity ? problemLabels(activity.problems, t) : [];
    // The count alone says nothing: the first problem in plain words beside it, as the activity card did.
    const warning = [problems.join(' · '), activity?.problems.lines[0]].filter(Boolean).join(' · ');
    return (
        <>
            <Pressable onPress={() => setOpen('trace')} accessibilityRole="button" style={styles.line}>
                <Icon name="Brain" size={14} color={theme.colors.textSecondary} />
                <Text variant="caption" weight="medium">
                    {t('chat.msg.how_i_got_this', 'How I got this answer')}
                </Text>
                {pills.map((pill) => (
                    <View key={pill} style={styles.pill}>
                        <Text variant="label" tone="secondary">
                            {pill}
                        </Text>
                    </View>
                ))}
                {activity?.problems.noSearch ? (
                    <Text variant="label" tone="tertiary">
                        {t('chat_steps.problem.no_search', 'Could not search the internet')}
                    </Text>
                ) : null}
                {problems.length > 0 ? (
                    <Text variant="label" tone="warning" numberOfLines={2}>
                        {warning}
                    </Text>
                ) : null}
                <View style={styles.grow} />
                <Icon name="ChevronRight" size={12} color={theme.colors.textMuted} />
            </Pressable>
            <AnswerTraceSheet
                message={message}
                visible={open === 'trace'}
                onClose={() => setOpen(null)}
                onOpenPrivacy={() => setOpen('privacy')}
                activity={activity}
            />
            <PrivacySheet message={message} visible={open === 'privacy'} onClose={() => setOpen(null)} />
        </>
    );
}
