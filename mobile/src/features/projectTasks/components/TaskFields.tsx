/**
 * The fields of one task: what needs doing, the description, status,
 * priority, due date and who it is given to (the project's members, by name).
 * Read-only for someone who may only view the project.
 */

import React from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { CheckRow, Segmented, Text, TextField } from '@/shared/ui';

import { DueDateField } from './DueDateField';
import { toggleAssignee, TITLE_MAX, type TaskDraft } from '../model/draft';
import { priorityLabel, statusLabel } from '../model/taskText';
import { TASK_PRIORITIES, TASK_STATUSES, type TaskPerson } from '../model/types';

function People({ draft, people, set, editable }: { draft: TaskDraft; people: readonly TaskPerson[]; set: (patch: Partial<TaskDraft>) => void; editable: boolean }) {
    const t = useTranslation();
    if (people.length === 0) return <Text tone="secondary">{t('project_tasks.no_people', 'Nobody to give this to yet.')}</Text>;
    return (
        <View>
            {people.map((p) => (
                <CheckRow
                    key={p.id}
                    label={p.name}
                    checked={draft.assigneeIds.includes(p.id)}
                    onToggle={() => editable && set({ assigneeIds: toggleAssignee(draft.assigneeIds, p.id) })}
                />
            ))}
        </View>
    );
}

export function TaskFields({
    draft,
    set,
    people,
    editable,
}: {
    draft: TaskDraft;
    set: (patch: Partial<TaskDraft>) => void;
    people: readonly TaskPerson[];
    editable: boolean;
}) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.stack}>
            <TextField
                label={t('project_tasks.title_label', 'What needs to be done?')}
                value={draft.title}
                onChangeText={(title) => set({ title })}
                maxLength={TITLE_MAX}
                editable={editable}
                testID="task-title"
            />
            <TextField
                label={t('project_tasks.description_label', 'Description')}
                placeholder={t('project_tasks.description_placeholder', 'Context, steps, what done looks like…')}
                value={draft.description}
                onChangeText={(description) => set({ description })}
                multiline
                editable={editable}
            />
            <Text variant="label" tone="secondary">
                {t('project_tasks.status_label', 'Status')}
            </Text>
            <Segmented
                value={draft.status}
                onChange={(status) => editable && set({ status })}
                fullWidth
                options={TASK_STATUSES.map((s) => ({ value: s, label: statusLabel(t, s) }))}
            />
            <Text variant="label" tone="secondary">
                {t('project_tasks.priority_label', 'Priority')}
            </Text>
            <Segmented
                value={draft.priority}
                onChange={(priority) => editable && set({ priority })}
                fullWidth
                options={TASK_PRIORITIES.map((p) => ({ value: p, label: priorityLabel(t, p) }))}
            />
            <DueDateField value={draft.dueDate} onChange={(dueDate) => set({ dueDate })} disabled={!editable} />
            <Text variant="label" tone="secondary">
                {t('project_tasks.assignees', 'Assigned to')}
            </Text>
            <People draft={draft} people={people} set={set} editable={editable} />
        </View>
    );
}

const makeStyles = (theme: Theme) => ({
    stack: { gap: theme.spacing.md } satisfies ViewStyle,
});
