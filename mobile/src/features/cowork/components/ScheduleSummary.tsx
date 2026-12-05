/** Where a task stands (the one status word), how it repeats, and when it runs next or why it is off. */

import React from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Badge, Text } from '@/shared/ui';

import { useTaskStatus } from '../hooks/useTaskStatus';
import { describeMoment, repeatLabel } from '../model/schedule';
import { offSentence, taskStatusLabel, taskStatusTone, type TaskWork } from '../model/taskStatus';
import type { CoworkSchedule } from '../model/types';

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        root: { gap: theme.spacing.sm },
        badges: { flexDirection: 'row', gap: theme.spacing.sm },
    });

function nextLine(schedule: CoworkSchedule, t: TranslateFn): string {
    const off = offSentence(schedule, t);
    if (off) return off;
    if (schedule.nextRunAt) return t('mobile.cowork.next_when', 'Next: {when}', { when: describeMoment(schedule.nextRunAt) });
    return t('mobile.cowork.no_next_run', 'No next run scheduled');
}

export function ScheduleSummary({ schedule, work = null }: { schedule: CoworkSchedule; work?: TaskWork | null }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const status = useTaskStatus(schedule, work);
    return (
        <View style={styles.root}>
            <View style={styles.badges}>
                {status ? <Badge label={taskStatusLabel(status, t)} tone={taskStatusTone(status)} testID="cowork-status" /> : null}
                {schedule.repeatInterval ? <Badge label={repeatLabel(schedule.repeatInterval)} tone="neutral" /> : null}
            </View>
            <Text variant="caption" tone="tertiary">
                {nextLine(schedule, t)}
            </Text>
        </View>
    );
}
