/**
 * Tasks — a team project's tasks (the web's Tasks tab, as a phone list): its
 * board's columns one under the other, mine or everyone's, a tick to complete
 * one, and a sheet to make, change, give or delete one. Editors make and
 * change tasks; someone who may only view reads them.
 */

import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { describeError } from '@/core/api/errors';
import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { BlockList, cardRows, useUserRefresh, type Block } from '@/shared/patterns';
import { Banner, Button, EmptyState, FilterPills, ListSkeleton, SectionLabel } from '@/shared/ui';

import { TaskRow } from './TaskRow';
import { TaskSheet } from './TaskSheet';
import { useProjectTasks } from '../hooks/queries';
import { useTickTask } from '../hooks/useTickTask';
import { projectBoard, type StatusGroup, type TaskWho } from '../model/board';
import { statusLabel } from '../model/taskText';
import type { ProjectTask, TaskPerson } from '../model/types';

type Open = { task: ProjectTask | null; key: number } | null;

function groupBlocks(groups: StatusGroup<ProjectTask>[], label: (g: StatusGroup<ProjectTask>) => string, row: (task: ProjectTask) => React.ReactElement): Block[] {
    return groups.flatMap((g) => [
        { key: `label:${g.status}`, gap: 'section' as const, render: () => <SectionLabel label={label(g)} /> },
        ...cardRows({ key: g.status, rows: g.items, rowKey: (task) => task.id, render: row, gap: 'none' }),
    ]);
}

export function ProjectTasksTab({ projectId, people, meId }: { projectId: string; people: readonly TaskPerson[]; meId: string | undefined }) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const tasks = useProjectTasks(projectId);
    const tick = useTickTask();
    const refresh = useUserRefresh(() => tasks.refetch());
    const [who, setWho] = useState<TaskWho>('all');
    const [open, setOpen] = useState<Open>(null);
    if (tasks.isLoading) return <ListSkeleton />;

    const role = tasks.data?.role ?? null;
    const editable = role === 'owner' || role === 'editor';
    const groups = projectBoard(tasks.data?.tasks ?? [], who, meId);
    const show = (task: ProjectTask | null) => setOpen({ task, key: Date.now() });
    const row = (task: ProjectTask) => <TaskRow task={task} canTick={editable} onTick={(x) => tick(projectId, x)} onPress={show} />;
    const head: Block = {
        key: 'head',
        gap: 'none',
        render: () => (
            <View style={styles.head}>
                <FilterPills<TaskWho>
                    value={who}
                    onChange={setWho}
                    options={[
                        { value: 'all', label: t('project_tasks.who_all', 'All tasks') },
                        { value: 'mine', label: t('project_tasks.who_me', 'Given to me') },
                    ]}
                />
                {editable ? <Button label={t('project_tasks.new', 'New task')} iconName="Plus" variant="secondary" size="sm" onPress={() => show(null)} testID="tasks-new" /> : null}
            </View>
        ),
    };
    const body: Block[] = tasks.isError
        ? [{ key: 'error', gap: 'section', render: () => <Banner tone="error">{describeError(tasks.error).message}</Banner> }]
        : groups.length === 0
          ? [{ key: 'empty', gap: 'section', render: () => <EmptyState icon="CheckSquare" title={t('project_tasks.empty_title', 'No tasks yet')} message={t('project_tasks.empty_desc', 'Write down what needs doing, give it to someone, and link the documents, notebooks and chats it is about. Or make tasks from the action items of a meeting.')} /> }]
          : groupBlocks(groups, (g) => `${statusLabel(t, g.status)} · ${g.items.length}`, row);
    return (
        <>
            <BlockList blocks={[head, ...body]} refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} contentContainerStyle={styles.content} testID="project-tasks" />
            {open ? (
                <TaskSheet key={open.key} projectId={projectId} task={open.task} people={people} role={role} meId={meId} visible onClose={() => setOpen(null)} />
            ) : null}
        </>
    );
}

const makeStyles = (theme: Theme) => ({
    content: { paddingHorizontal: theme.spacing.lg, paddingTop: theme.spacing.lg, paddingBottom: theme.spacing.xxxl } satisfies ViewStyle,
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: theme.spacing.sm, flexWrap: 'wrap' } satisfies ViewStyle,
});
