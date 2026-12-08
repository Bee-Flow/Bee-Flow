/**
 * What the assistant did for this answer (the web's ChatActivity.tsx), as ONE
 * line with the steps behind it: while the turn runs, the step going on now
 * and which step it is; after it, what was done in a sentence ("Searched the
 * web · read 2 files · changed Budget.xlsx"). A tap on the line opens the
 * steps, grouped by what they were about; a tap on a step opens its raw input
 * and result.
 *
 * The rules are the web's own (mirror/activityModel.ts): a failed look-up the
 * answer did not need is a quiet detour, a change that was not made is the
 * warning.
 */

import React, { useState } from 'react';
import { Pressable, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { currentStep, problemLabels, summaryClauses, webSourcesOf, type ActivityStep, type StepStatus } from '@/features/chat/mirror/activityModel';
import { activityOf } from '@/features/chat/model/activity';
import type { ToolRow } from '@/features/chat/model/toolDisplay';
import type { ChatMessage } from '@/features/chat/model/types';
import { Icon, Spinner, Text } from '@/shared/ui';

import { ActivitySteps } from './ActivitySteps';

const makeStyles = (theme: Theme) => ({
    card: {
        marginBottom: theme.spacing.md,
        borderRadius: theme.radii.md,
        borderWidth: 1,
        borderColor: theme.colors.borderDefault,
        backgroundColor: theme.colors.bgSecondary,
        padding: theme.spacing[2.5],
    },
    header: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing[1.5], minHeight: 28 },
    words: { flex: 1 },
    problems: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.xs, marginTop: theme.spacing.xs },
    steps: { marginTop: theme.spacing[1.5] },
});

/** The one line: while running the step going on and which it is, after the turn the sentence of what was done. */
function lineOf({ steps, statuses, rows, streaming }: { steps: ActivityStep[]; statuses: StepStatus[]; rows: ToolRow[]; streaming: boolean }, t: TranslateFn): { line: string; beside: string | null } {
    if (streaming) {
        const current = currentStep(steps);
        if (!current) return { line: t('chat.act.working', 'Working'), beside: String(rows.length) };
        return { line: rows[current.index]?.title ?? t('chat.act.working', 'Working'), beside: t('chat_steps.step_n', 'step {n}', { n: current.index + 1 }) };
    }
    const clauses = summaryClauses(steps, statuses, t, webSourcesOf(steps, statuses, '').others.length);
    return { line: clauses.length > 0 ? clauses.join(' · ') : t('chat_file_steps.title', 'What I did'), beside: null };
}

export function ActivityCard({ message }: { message: ChatMessage }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const [open, setOpen] = useState(false);
    const activity = activityOf(message, t);
    const { tools, rows, steps, statuses, problems, streaming } = activity;
    if (tools.length === 0) return null;

    const labels = streaming ? [] : problemLabels(problems, t);
    const { line, beside } = lineOf({ steps, statuses, rows, streaming }, t);
    const warning = [labels.join(' · '), open ? null : problems.lines[0]].filter(Boolean).join(' · ');

    return (
        <View style={styles.card}>
            <Pressable
                onPress={() => setOpen((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                accessibilityLabel={line}
                style={styles.header}
            >
                {streaming ? <Spinner /> : <Icon name="ListChecks" size={13} color={theme.colors.textSecondary} />}
                <Text variant="caption" tone="secondary" weight="medium" numberOfLines={2} style={styles.words}>
                    {line}
                </Text>
                {beside ? (
                    <Text variant="label" tone="tertiary">
                        {beside}
                    </Text>
                ) : null}
                <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size={13} color={theme.colors.textMuted} />
            </Pressable>
            {!streaming && problems.noSearch ? (
                <Text variant="label" tone="tertiary">
                    {t('chat_steps.problem.no_search', 'Could not search the internet')}
                </Text>
            ) : null}
            {labels.length > 0 ? (
                <View style={styles.problems}>
                    <Icon name="TriangleAlert" size={11} color={theme.colors.warning} />
                    <Text variant="label" tone="warning" numberOfLines={2} style={styles.words}>
                        {warning}
                    </Text>
                </View>
            ) : null}
            {open ? (
                <View style={styles.steps}>
                    <ActivitySteps activity={activity} />
                </View>
            ) : null}
        </View>
    );
}
