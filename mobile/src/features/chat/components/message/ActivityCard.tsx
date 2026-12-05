/**
 * What the assistant did for this answer, while it does it (the web's
 * ChatActivity.jsx): a numbered row per tool call — the live one spinning,
 * finished ones ticked, a failure in words — with the total time in the
 * header. A tap on a row opens its raw input and result.
 *
 * The card stays after the turn: the tools are the story of the answer, not
 * debugging output.
 */

import React, { useState } from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { groupSteps } from '@/features/chat/model/activityGroups';
import { recoveredSteps, stepFileOf } from '@/features/chat/model/officeSteps';
import { describeTool, formatDurationMs, visibleTools, type ToolRow } from '@/features/chat/model/toolDisplay';
import type { ChatMessage, ToolActivity } from '@/features/chat/model/types';
import { Icon, Spinner, Text } from '@/shared/ui';

import { ActivityRow } from './ActivityRow';
import { ActivityRun } from './ActivityRun';
import { ToolOutputSheet } from './ToolOutputSheet';

const makeStyles = (theme: Theme) => ({
    card: {
        marginBottom: theme.spacing.md,
        borderRadius: theme.radii.md,
        borderWidth: 1,
        borderColor: theme.colors.borderDefault,
        backgroundColor: theme.colors.bgSecondary,
        padding: theme.spacing[2.5],
    },
    header: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing[1.5], marginBottom: theme.spacing[1.5] },
    failed: { marginLeft: 'auto' as const, flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.spacing.xs },
});

export function ActivityCard({ message }: { message: ChatMessage }) {
    const t = useTranslation();
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    const [open, setOpen] = useState<ToolActivity | null>(null);
    const tools = visibleTools(message.tools);
    if (tools.length === 0) return null;

    const streaming = Boolean(message.streaming);
    const described = tools.map((tool) => describeTool(tool, { streaming, t }));
    // A failed call the assistant then did well (the same tool, or a step on the same file) reads as done, after a second try.
    const recovered = recoveredSteps(tools.map((tool) => tool.name), described.map((row) => row.status), tools.map((tool) => stepFileOf(tool.args)));
    const rows: ToolRow[] = described.map((row, i) => (recovered.has(i)
        ? { ...row, status: 'done', error: null, outcome: t('chat_file_steps.after_retry', 'after a second try') }
        : row));
    const failed = rows.filter((row) => row.status === 'failed').length;
    const total = formatDurationMs(rows.reduce((sum, row) => sum + (row.durationMs ?? 0), 0) || null);

    return (
        <View style={styles.card}>
            <View style={styles.header}>
                {streaming ? <Spinner /> : <Icon name="Wrench" size={13} color={theme.colors.textSecondary} />}
                <Text variant="caption" tone="secondary" weight="medium">
                    {streaming ? t('chat.act.working', 'Working') : t('chat.msg.tools_used', 'Tools Used')}
                </Text>
                <Text variant="label" tone="tertiary">
                    {String(rows.length)}
                </Text>
                {!streaming && total ? (
                    <Text variant="label" tone="tertiary">
                        {total}
                    </Text>
                ) : null}
                {failed > 0 ? (
                    <View style={styles.failed}>
                        <Icon name="TriangleAlert" size={11} color={theme.colors.warning} />
                        <Text variant="label" tone="warning">
                            {t('chat.act.failed_count', '{n} failed', { n: failed })}
                        </Text>
                    </View>
                ) : null}
            </View>
            {groupSteps(tools.map((tool) => tool.name), rows.map((row) => row.status)).map((group) => {
                if (group.kind === 'run') {
                    return <ActivityRun key={group.indices[0]} name={group.name} indices={group.indices} rows={rows} onOpen={(i) => setOpen(tools[i] ?? null)} />;
                }
                const row = rows[group.index];
                return row ? <ActivityRow key={tools[group.index]?.id ?? group.index} n={group.index + 1} row={row} onOpen={() => setOpen(tools[group.index] ?? null)} /> : null;
            })}
            <ToolOutputSheet tool={open} onClose={() => setOpen(null)} />
        </View>
    );
}
