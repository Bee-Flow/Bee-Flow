/**
 * One task in a sheet: a new one in a project, or an existing one to change.
 * An editor saves only the fields that changed; the person who made the task,
 * or the project's owner, can delete it after a confirmation. Someone who may
 * only view the project reads it.
 */

import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { FormSheet, useConfirm } from '@/shared/patterns';
import { Button } from '@/shared/ui';

import { TaskFields } from './TaskFields';
import { untitled } from './TaskRow';
import { useCreateTask, useDeleteTask, useUpdateTask } from '../hooks/mutations';
import { draftFrom, draftValid, inputFrom, patchFrom, type TaskDraft } from '../model/draft';
import type { ProjectTask, TaskPerson, TaskRole } from '../model/types';

export interface TaskSheetProps {
    projectId: string;
    /** The task to change; null makes a new one. */
    task: ProjectTask | null;
    /** Who the task can be given to. */
    people: readonly TaskPerson[];
    role: TaskRole | null;
    meId: string | undefined;
    visible: boolean;
    onClose: () => void;
    /** A new task starts with these (a task I make from My tasks is mine). */
    defaults?: Partial<TaskDraft>;
    /** Said under the title: the project the task is in. */
    subtitle?: string;
}

function useTaskSave({ projectId, task, onClose }: Pick<TaskSheetProps, 'projectId' | 'task' | 'onClose'>) {
    const create = useCreateTask(projectId);
    const update = useUpdateTask();
    const save = (draft: TaskDraft) => {
        if (!task) {
            create.mutate(inputFrom(draft), { onSuccess: onClose });
            return;
        }
        const patch = patchFrom(draft, task);
        if (Object.keys(patch).length === 0) onClose();
        else update.mutate({ projectId, id: task.id, patch }, { onSuccess: onClose });
    };
    return { save, pending: create.isPending || update.isPending, error: create.error ?? update.error };
}

export function TaskSheet(props: TaskSheetProps) {
    const { projectId, task, people, role, meId, visible, onClose, defaults, subtitle } = props;
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const confirm = useConfirm();
    const [draft, setDraft] = useState<TaskDraft>(() => draftFrom(task, defaults));
    const { save, pending, error } = useTaskSave(props);
    const remove = useDeleteTask(projectId);
    const editable = role === 'owner' || role === 'editor';
    const canDelete = Boolean(task) && editable && (task?.createdBy === meId || role === 'owner');

    const drop = async () => {
        if (!task) return;
        const ok = await confirm({
            title: t('project_tasks.delete_title', 'Delete this task?'),
            message: t('project_tasks.delete_named', '"{name}" disappears for everyone in the project.', { name: untitled(task, t) }),
            confirmLabel: t('project_tasks.delete', 'Delete'),
        });
        if (ok) remove.mutate(task.id, { onSuccess: onClose });
    };

    return (
        <FormSheet
            visible={visible}
            onClose={onClose}
            title={task ? t('project_tasks.edit_title', 'Task') : t('project_tasks.new_title', 'New task')}
            subtitle={subtitle}
            submitLabel={editable ? (task ? t('common.save', 'Save') : t('project_tasks.create', 'Create task')) : t('project_tasks.close', 'Close')}
            onSubmit={() => (editable ? save(draft) : onClose())}
            canSubmit={!editable || draftValid(draft)}
            submitting={pending}
            error={error ?? remove.error}
        >
            <TaskFields draft={draft} set={(patch) => setDraft((was) => ({ ...was, ...patch }))} people={people} editable={editable} />
            {canDelete ? (
                <View style={styles.delete}>
                    <Button label={t('project_tasks.delete', 'Delete')} variant="danger" size="sm" iconName="Trash2" onPress={() => void drop()} loading={remove.isPending} testID="task-delete" />
                </View>
            ) : null}
        </FormSheet>
    );
}

const makeStyles = (theme: Theme) => ({
    delete: { marginTop: theme.spacing.lg, alignItems: 'flex-start' } satisfies ViewStyle,
});
