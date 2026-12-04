/**
 * My work, on top of My tasks: what is due this week, which meetings come in
 * the next seven days and what waits for my decision, each a row that goes to
 * the thing itself. A column with nothing in it is left out; when nothing at
 * all is there it says what will appear, once everything has answered.
 */

import { useRouter } from 'expo-router';
import React from 'react';
import { View, type ViewStyle } from 'react-native';

import { formatDate, useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { dueText, isOverdue, tasksDueSoon, type MyTask, type StripMeeting } from '@/features/projectTasks';
import { Card, ListRow, SectionLabel, Text } from '@/shared/ui';

import { useApprovalsWaiting, useMeetingsNextWeek } from '../hooks/useMyWork';

/** Rows shown per column; the rest is a line that says how many more. */
const ROWS = 4;

interface Row {
    id: string;
    label: string;
    hint?: string;
    onPress: () => void;
}

function Column({ title, rows, testID }: { title: string; rows: readonly Row[]; testID: string }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.column} testID={testID}>
            <Text variant="label" tone="secondary">{`${title} · ${rows.length}`}</Text>
            <Card padded={false}>
                {rows.slice(0, ROWS).map((row) => (
                    <ListRow key={row.id} title={row.label} meta={row.hint} onPress={row.onPress} testID={`${testID}-${row.id}`} />
                ))}
            </Card>
            {rows.length > ROWS ? (
                <Text variant="caption" tone="tertiary">{t('my_work.strip.more', 'and {count} more', { count: rows.length - ROWS })}</Text>
            ) : null}
        </View>
    );
}

/** `Thu 12 Dec · 14:00`; a whole day has no time. */
function when(m: StripMeeting): string {
    const day = formatDate(m.at, { weekday: 'short', day: 'numeric', month: 'short' });
    return m.dateOnly ? day : `${day} · ${formatDate(m.at, { hour: '2-digit', minute: '2-digit' })}`;
}

export function MyWorkStrip({ tasks, tasksReady, onOpenTask }: { tasks: readonly MyTask[]; tasksReady: boolean; onOpenTask: (item: MyTask) => void }) {
    const t = useTranslation();
    const router = useRouter();
    const styles = useThemedStyles(makeStyles);
    const meetings = useMeetingsNextWeek();
    const approvals = useApprovalsWaiting();
    const due: Row[] = tasksDueSoon(tasks).map((item) => ({
        id: item.task.id,
        label: item.task.title || t('project_tasks.untitled', 'Untitled task'),
        hint: item.task.dueDate ? `${isOverdue(item.task.dueDate, item.task.status) ? `${t('project_frame.my_tasks.due_overdue', 'Overdue')} · ` : ''}${dueText(item.task.dueDate)}` : undefined,
        onPress: () => onOpenTask(item),
    }));
    const met: Row[] = meetings.meetings.map((m) => ({ id: m.id, label: m.title || t('meetings.untitled', 'Untitled meeting'), hint: when(m), onPress: () => router.push('/upcoming-meetings') }));
    const asked: Row[] = approvals.approvals.map((a) => ({ id: a.id, label: a.prompt || t('approvals.untitled', 'Approval requested'), onPress: () => router.push(`/approvals/${encodeURIComponent(a.id)}`) }));
    const empty = due.length + met.length + asked.length === 0;
    if (empty && (!tasksReady || meetings.loading || approvals.loading)) return null;
    return (
        <View style={styles.strip} testID="my-work-strip">
            <SectionLabel label={t('my_work.strip.heading', 'My work')} />
            {empty ? (
                <Text variant="caption" tone="secondary">
                    {t('my_work.strip.empty', 'Your tasks that are due this week, your meetings in the next 7 days and approvals waiting for you appear here.')}
                </Text>
            ) : null}
            {due.length > 0 ? <Column title={t('my_work.strip.tasks', 'Tasks due this week')} rows={due} testID="my-work-tasks" /> : null}
            {met.length > 0 ? <Column title={t('my_work.strip.meetings', 'Meetings in the next 7 days')} rows={met} testID="my-work-meetings" /> : null}
            {asked.length > 0 ? <Column title={t('my_work.strip.approvals', 'Waiting for your decision')} rows={asked} testID="my-work-approvals" /> : null}
        </View>
    );
}

const makeStyles = (theme: Theme) => ({
    strip: { gap: theme.spacing.md } satisfies ViewStyle,
    column: { gap: theme.spacing.xs } satisfies ViewStyle,
});
