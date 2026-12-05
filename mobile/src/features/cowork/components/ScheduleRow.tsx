/** One Cowork task on the hub: when it next runs while it is on, else its status word (why it is off, or what waits). */

import { useRouter } from 'expo-router';
import React from 'react';

import { timeAgo, useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { Icon, ListRow } from '@/shared/ui';

import { useTaskStatus } from '../hooks/useTaskStatus';
import { describeSchedule } from '../model/schedule';
import { taskStatusLabel } from '../model/taskStatus';
import type { CoworkSchedule } from '../model/types';

export function ScheduleRow({ schedule }: { schedule: CoworkSchedule }) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const status = useTaskStatus(schedule) ?? 'scheduled';
    const on = status === 'scheduled';
    const alert = status === 'failed' || status === 'needs';
    return (
        <ListRow
            title={schedule.title}
            subtitle={
                on
                    ? describeSchedule({ presetId: '', runAt: schedule.nextRunAt, repeatInterval: schedule.repeatInterval })
                    : taskStatusLabel(status, t)
            }
            meta={schedule.lastRunAt ? timeAgo(schedule.lastRunAt) : undefined}
            leading={
                <Icon
                    name={on ? 'Clock' : alert ? 'CircleAlert' : status === 'paused' ? 'Pause' : 'Check'}
                    size={16}
                    color={on ? theme.colors.accentText : alert ? theme.colors.warningInk : theme.colors.textMuted}
                />
            }
            onPress={() => router.push(`/cowork/${schedule.id}`)}
        />
    );
}
