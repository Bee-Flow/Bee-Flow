/**
 * A schedule's past runs. Bounded by the server (25 by default), so the section maps its rows. Each row says the run's
 * status in the task's words and one plain line (the server's own sentence where it has one, else the first line of
 * what came out). A tap opens it: why it went that way, its whole result as Markdown, the raw error under "Technical
 * details", and only then is its receipt read. The web's task/CoworkTaskRuns.tsx.
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { timeAgo, useTranslation } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { nOf } from '@/shared/lib/plural';
import { Markdown } from '@/shared/markdown';
import { Icon, ListRow, Section, Text } from '@/shared/ui';

import { ReceiptNote } from './ReceiptNote';
import { runLine, runMarkdown, runReason, runStatus } from '../model/runs';
import { taskStatusLabel, type TaskStatus } from '../model/taskStatus';
import type { CoworkRun } from '../model/types';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        opened: { paddingHorizontal: theme.spacing.md, paddingBottom: theme.spacing.sm, gap: theme.spacing.sm },
    });

/** A run's icon and its colour, by its status. */
function runIcon(status: TaskStatus, theme: Theme) {
    if (status === 'failed') return { name: 'CircleAlert', color: theme.colors.error } as const;
    if (status === 'needs') return { name: 'Clock', color: theme.colors.warningInk } as const;
    if (status === 'running') return { name: 'Loader', color: theme.colors.accentText } as const;
    if (status === 'stopped' || status === 'nothing') return { name: 'Minus', color: theme.colors.textMuted } as const;
    return { name: 'Check', color: theme.colors.success } as const;
}

function OpenedRun({ scheduleId, run, line, markdown }: { scheduleId: string; run: CoworkRun & { id: string }; line: string; markdown: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const reason = runReason(run, t);
    return (
        <View style={styles.opened} testID="cowork-run-opened">
            {reason !== line && reason !== markdown.trim() ? (
                <Text variant="body" tone="secondary" selectable testID="cowork-run-reason">
                    {reason}
                </Text>
            ) : null}
            {markdown ? <Markdown value={markdown} streaming={false} /> : null}
            {run.error ? (
                <Text variant="caption" tone="tertiary" selectable>
                    {`${t('cowork_task.technical', 'Technical details')}: ${run.error}`}
                </Text>
            ) : null}
            <ReceiptNote scheduleId={scheduleId} runId={run.id} />
        </View>
    );
}

function RunLine({ scheduleId, run }: { scheduleId: string; run: CoworkRun }) {
    const t = useTranslation(); // also re-renders when the language changes: timeAgo speaks it
    const theme = useTheme();
    const [open, setOpen] = useState(false);
    const status = runStatus(run);
    const icon = runIcon(status, theme);
    const markdown = runMarkdown(run);
    const line = runLine(run, t, markdown);
    const id = run.id;
    return (
        <View>
            <ListRow
                title={taskStatusLabel(status, t)}
                subtitle={open ? undefined : line}
                wrapTitle
                meta={timeAgo(run.finishedAt ?? run.startedAt ?? run.createdAt)}
                chevron={false}
                onPress={id ? () => setOpen((v) => !v) : undefined}
                leading={<Icon name={icon.name} size={16} color={icon.color} />}
                testID={id ? `cowork-run-${id}` : undefined}
            />
            {open && id ? <OpenedRun scheduleId={scheduleId} run={{ ...run, id }} line={line} markdown={markdown} /> : null}
        </View>
    );
}

export function ScheduleHistory({
    scheduleId,
    runCount,
    runs,
}: {
    scheduleId: string;
    runCount: number;
    runs: CoworkRun[] | undefined;
}) {
    const t = useTranslation();
    return (
        <Section
            title={t('documents.history', 'History')}
            subtitle={nOf(t, 'mobile.cowork.ran', runCount, ['Ran once', 'Ran {count} times'])}
        >
            {runs && runs.length > 0 ? (
                runs.map((r, i) => <RunLine key={r.id ?? i} scheduleId={scheduleId} run={r} />)
            ) : (
                <Text variant="caption" tone="tertiary">
                    {t('mobile.cowork.nothing_ran', 'Nothing has run yet.')}
                </Text>
            )}
        </Section>
    );
}
