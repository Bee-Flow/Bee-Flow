/**
 * One task in a list: a tick to complete it (or open it again), its title,
 * and a line with the project it belongs to, when it is due (and that it is
 * late) and how urgent it is. The row opens the task.
 */

import * as Haptics from 'expo-haptics';
import React from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { formatDate, useTranslation, type TranslateFn } from '@/core/i18n';
import { useTheme, useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Icon, ListRow } from '@/shared/ui';

import { dueState, priorityLabel, statusLabel } from '../model/taskText';
import type { ProjectTask } from '../model/types';

/** The due date as the reader's calendar shows it (a date key, read as a local day). */
export function dueText(dueDate: string): string {
    return formatDate(new Date(`${dueDate}T00:00:00`), { day: 'numeric', month: 'short' });
}

/** The line under the title: project, status when asked, due date, a priority worth a mention. */
export function taskLine(task: ProjectTask, t: TranslateFn, extra: { projectName?: string; withStatus?: boolean } = {}): string {
    const parts: string[] = [];
    if (extra.projectName) parts.push(extra.projectName);
    if (extra.withStatus) parts.push(statusLabel(t, task.status));
    if (task.dueDate) {
        if (dueState(task.dueDate, task.status) === 'overdue') parts.push(t('project_frame.my_tasks.due_overdue', 'Overdue'));
        parts.push(dueText(task.dueDate));
    }
    if (task.priority === 'high' || task.priority === 'urgent') parts.push(priorityLabel(t, task.priority));
    return parts.join(' · ');
}

export function untitled(task: ProjectTask, t: TranslateFn): string {
    return task.title || t('project_tasks.untitled', 'Untitled task');
}

function Tick({ done, disabled, label, onToggle }: { done: boolean; disabled: boolean; label: string; onToggle: () => void }) {
    const theme = useTheme();
    const styles = useThemedStyles(makeStyles);
    return (
        <Pressable
            onPress={() => {
                void Haptics.selectionAsync();
                onToggle();
            }}
            disabled={disabled}
            hitSlop={10}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: done, disabled }}
            accessibilityLabel={label}
            testID="task-tick"
        >
            <View style={[styles.box, done && styles.done, disabled && styles.disabled]}>
                {done ? <Icon name="Check" size={14} color={theme.colors.accentPrimaryFg} /> : null}
            </View>
        </Pressable>
    );
}

export function TaskRow({
    task,
    projectName,
    withStatus,
    canTick,
    onTick,
    onPress,
}: {
    task: ProjectTask;
    /** Said on the row when the list mixes projects. */
    projectName?: string;
    /** Said on the row when the list is not grouped by status. */
    withStatus?: boolean;
    canTick: boolean;
    onTick: (task: ProjectTask) => void;
    onPress: (task: ProjectTask) => void;
}) {
    const t = useTranslation();
    const title = untitled(task, t);
    const done = task.status === 'done';
    return (
        <ListRow
            title={title}
            subtitle={taskLine(task, t, { projectName, withStatus }) || undefined}
            leading={
                <Tick
                    done={done}
                    disabled={!canTick}
                    label={done ? t('project_tasks.mark_open', 'Mark as not done') : t('project_tasks.mark_done', 'Mark as done')}
                    onToggle={() => onTick(task)}
                />
            }
            onPress={() => onPress(task)}
            testID={`task-${task.id}`}
        />
    );
}

const makeStyles = (theme: Theme) => ({
    box: {
        width: 22,
        height: 22,
        borderRadius: 11,
        borderWidth: 2,
        borderColor: theme.colors.borderDefault,
        alignItems: 'center',
        justifyContent: 'center',
    } satisfies ViewStyle,
    done: { borderColor: theme.colors.accentPrimary, backgroundColor: theme.colors.accentPrimary } satisfies ViewStyle,
    disabled: { opacity: 0.4 } satisfies ViewStyle,
});
