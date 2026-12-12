/**
 * What can be done with a task from a phone: Stop while something is on the go (Stopping until it ended), else Run
 * now and, where it applies, Pause or Resume; Save as template behind a question that says what colleagues get; Delete
 * last, behind a question. A task the server switched off (it
 * waits for a time, for its first look, or its one run is over) has no Resume: the screen says what it waits for.
 * The web's QuickButtons (components/cowork/task/TaskQuickActions.tsx).
 */

import { useRouter } from 'expo-router';
import React from 'react';
import { StyleSheet, View } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { useConfirm } from '@/shared/patterns';
import { Button, useToast } from '@/shared/ui';

import { useDeleteSchedule, useRunScheduleNow, useStopSchedule, useToggleSchedule } from '../hooks/mutations';
import { useSaveAsTemplate } from '../hooks/templates';
import { waitsForSteps } from '../model/taskState';
import { canSwitch, isLiveStatus, type TaskStatus } from '../model/taskStatus';
import type { CoworkSchedule } from '../model/types';

const makeStyles = (theme: Theme) => StyleSheet.create({ actions: { gap: theme.spacing.sm } });

export function useScheduleActions(id: string, onStopped: () => void) {
    const t = useTranslation();
    const router = useRouter();
    const confirm = useConfirm();
    const { toast } = useToast();
    const onError = (error: Error) => toast(describeError(error).message, 'error');
    const toggle = useToggleSchedule(id, { onError });
    const fireNow = useRunScheduleNow(id, {
        onSuccess: () => toast(t('mobile.cowork.started', 'Started. The result will arrive as a notification.')),
        onError,
    });
    const stop = useStopSchedule(id, { onSuccess: onStopped, onError });
    const remove = useDeleteSchedule(id, { onSuccess: () => router.back(), onError });
    /** The server hard-deletes the schedule and its runs, so a stray tap must not. */
    const askRemove = async (schedule: CoworkSchedule) => {
        const ok = await confirm({
            title: t('cowork.delete.heading', 'Delete this cowork?'),
            message: t('cowork.delete.consequence', '“{title}” stops running and its history is removed. This can’t be undone.', {
                title: schedule.title,
            }),
            confirmLabel: t('cowork.delete.confirm', 'Delete'),
        });
        if (ok) remove.mutate();
    };
    const save = useSaveAsTemplate(id, {
        onSuccess: () => toast(t('cowork_templates.saved', 'Saved. Colleagues find it under "Start from a template".')),
        onError,
    });
    /** Colleagues can start from it, so say what it keeps before it is shared with the organisation. */
    const askSave = async () => {
        const ok = await confirm({
            title: t('cowork_templates.save', 'Save as template'),
            message: t(
                'cowork_templates.save_hint',
                'Colleagues in your organisation can start from it. It keeps the brief, the schedule and the approved plan, without your connections, approvers or runs.',
            ),
            confirmLabel: t('cowork_templates.save', 'Save as template'),
            tone: 'primary',
        });
        if (ok) save.mutate();
    };
    return { toggle, fireNow, stop, remove, askRemove, save, askSave };
}

export type ScheduleActions = ReturnType<typeof useScheduleActions>;

/** The buttons while something is on the go: Stop, or Stopping until it ended. A start that is due has nothing to stop. */
function LiveButtons({ status, actions }: { status: TaskStatus; actions: ScheduleActions }) {
    const t = useTranslation();
    if (status === 'starting') return null;
    const stopping = status === 'stopping';
    return (
        <Button
            label={stopping ? t('cowork_task.action.stopping', 'Stopping…') : t('cowork_task.action.stop', 'Stop')}
            variant="secondary"
            iconName="Square"
            disabled={stopping}
            loading={actions.stop.isPending}
            onPress={() => actions.stop.mutate()}
            testID="cowork-task-stop"
        />
    );
}

export function TaskActions({ schedule, status, actions }: { schedule: CoworkSchedule; status: TaskStatus; actions: ScheduleActions }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const live = isLiveStatus(status);
    const byEvent = schedule.triggerKind !== 'schedule';
    const paused = schedule.isActive === false;
    return (
        <View style={styles.actions}>
            {live ? <LiveButtons status={status} actions={actions} /> : null}
            {!live && !byEvent && !waitsForSteps(schedule) ? (
                <Button
                    label={t('cowork_task.action.run_now', 'Run now')}
                    variant="secondary"
                    onPress={() => actions.fireNow.mutate()}
                    loading={actions.fireNow.isPending}
                />
            ) : null}
            {!live && canSwitch(schedule) ? (
                <Button
                    label={paused ? t('cowork_task.action.resume', 'Resume') : t('cowork_task.action.pause', 'Pause')}
                    variant="secondary"
                    onPress={() => actions.toggle.mutate(paused)}
                    loading={actions.toggle.isPending}
                />
            ) : null}
            <Button
                label={t('cowork_templates.save', 'Save as template')}
                variant="ghost"
                iconName="LayoutTemplate"
                onPress={() => void actions.askSave()}
                loading={actions.save.isPending}
                testID="cowork-save-template"
            />
            <Button
                label={t('common.delete', 'Delete')}
                variant="danger"
                disabled={live}
                onPress={() => void actions.askRemove(schedule)}
                loading={actions.remove.isPending}
                testID="cowork-delete"
            />
        </View>
    );
}
