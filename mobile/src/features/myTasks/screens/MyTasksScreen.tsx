/**
 * My tasks: every open task given to me across my team projects, with My
 * work on top (what is due this week, my meetings, approvals waiting). A
 * tick completes a task where it stands, and it stays in the list until I
 * leave, so a tick that was not meant can be taken back. The board lists my
 * tasks, finished ones too, by status; the web's Planning timeline does not
 * fit a phone and is left to the web.
 */

import React, { useState } from 'react';
import { type ViewStyle } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { filterMyTasks, groupMyTasks, NO_MY_TASKS_FILTERS, useTickTask, type MyTasksFilters, type MyTasksGrouping, type TaskProject } from '@/features/projectTasks';
import { BlockList, useUserRefresh, type Block } from '@/shared/patterns';
import { Banner, Button, EmptyState, ErrorState, ListSkeleton, Screen, ScreenHeader } from '@/shared/ui';

import { MyTaskSheet } from '../components/MyTaskSheet';
import { MyTasksToolbar, NewMyTask, type MyTasksView } from '../components/MyTasksToolbar';
import { MyWorkStrip } from '../components/MyWorkStrip';
import { boardBlocks, listBlocks, type RowHandlers } from '../components/taskBlocks';
import { useMyTasks, type MyTasksState } from '../hooks/useMyTasks';
import { findTask, withTicked } from '../model/view';

type Sheet = { project: TaskProject; taskId: string | null; round: number };

interface Layout {
    filters: MyTasksFilters;
    grouping: MyTasksGrouping;
    view: MyTasksView;
    ticked: ReadonlySet<string>;
    clear: () => void;
}

function failedBlock(data: MyTasksState, t: TranslateFn): Block[] {
    const failed = data.projects.filter((p) => data.facts[p.id]?.failed);
    if (failed.length === 0) return [];
    const text = failed.length === 1
        ? t('project_flow.my_tasks.failed_one', 'The tasks of {name} could not be loaded.', { name: failed[0]!.name })
        : t('project_flow.my_tasks.failed_other', 'The tasks of {count} projects could not be loaded.', { count: failed.length });
    const retry = () => failed.forEach((p) => data.facts[p.id]?.retry());
    return [{ key: 'failed', gap: 'section', render: () => <Banner tone="error" action={<Button label={t('project_home.retry', 'Try again')} variant="secondary" size="sm" onPress={retry} />}>{text}</Banner> }];
}

function bodyBlocks(data: MyTasksState, layout: Layout, h: RowHandlers, t: TranslateFn): Block[] {
    if (layout.view === 'board') return boardBlocks(filterMyTasks(data.all, layout.filters), t, h);
    const groups = groupMyTasks(filterMyTasks(withTicked(data.open, data.all, layout.ticked), layout.filters), layout.grouping, t);
    if (groups.length > 0) return listBlocks(groups, layout.grouping !== 'project', h);
    return [{
        key: 'no-match',
        gap: 'section',
        render: () => <EmptyState icon="Search" title={t('project_frame.my_tasks.no_match', 'No task of yours matches this filter.')} actionLabel={t('project_frame.my_tasks.show_all', 'Show all my tasks')} onAction={layout.clear} />,
    }];
}

export function MyTasksScreen() {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const data = useMyTasks();
    const tick = useTickTask();
    const refresh = useUserRefresh(() => data.refetch());
    const [filters, setFilters] = useState<MyTasksFilters>(NO_MY_TASKS_FILTERS);
    const [grouping, setGrouping] = useState<MyTasksGrouping>('project');
    const [view, setView] = useState<MyTasksView>('list');
    const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
    const [sheet, setSheet] = useState<Sheet | null>(null);
    const show = (project: TaskProject, taskId: string | null) => setSheet((was) => ({ project, taskId, round: (was?.round ?? 0) + 1 }));

    const writable = data.projects.filter((p) => data.facts[p.id]?.canAdd && (!filters.projectId || p.id === filters.projectId));
    const newTask = <NewMyTask projects={writable} onNew={(project) => show(project, null)} />;
    const h: RowHandlers = {
        canTick: (item) => data.facts[item.project.id]?.canAdd ?? false,
        onTick: (item) => {
            setTicked((was) => new Set(was).add(item.task.id));
            tick(item.project.id, item.task);
        },
        onOpen: (item) => show(item.project, item.task.id),
    };
    const strip: Block = { key: 'strip', gap: 'none', render: () => <MyWorkStrip tasks={data.open} tasksReady={!data.reading} onOpenTask={h.onOpen} /> };
    const nothing = data.open.length === 0 && ticked.size === 0 && (view === 'list' || data.all.length === 0);
    const withTasks = data.projects.filter((p) => data.open.some((item) => item.project.id === p.id));
    const toolbar: Block = {
        key: 'toolbar',
        gap: 'section',
        render: () => <MyTasksToolbar filters={filters} set={(patch) => setFilters((was) => ({ ...was, ...patch }))} grouping={grouping} setGrouping={setGrouping} view={view} setView={setView} projects={withTasks} />,
    };
    const empty: Block = {
        key: 'empty',
        gap: 'section',
        render: () => <EmptyState icon="CheckSquare" title={t('mobile.my_tasks.empty_title', 'No open tasks')} message={t('project_flow.my_tasks.empty', 'No open tasks for you. A task you make for yourself, or one a colleague gives you, shows up here.')} />,
    };
    const blocks: Block[] = nothing
        ? [strip, ...failedBlock(data, t), ...(data.reading ? [] : [empty])]
        : [strip, toolbar, ...failedBlock(data, t), ...bodyBlocks(data, { filters, grouping, view, ticked, clear: () => setFilters(NO_MY_TASKS_FILTERS) }, h, t)];
    const open = sheet?.taskId ? findTask(data.all, sheet.taskId) : null;

    return (
        <Screen edges={['top']}>
            <ScreenHeader title={t('my_work.title', 'Tasks')} showBack actions={newTask} />
            {data.projectsError ? (
                <ErrorState error={data.projectsError} onRetry={() => void data.refetch()} />
            ) : data.loading ? (
                <ListSkeleton />
            ) : (
                <BlockList blocks={blocks} refreshing={refresh.refreshing} onRefresh={refresh.onRefresh} contentContainerStyle={styles.content} testID="my-tasks" />
            )}
            {sheet && (!sheet.taskId || open) ? (
                <MyTaskSheet key={sheet.round} project={sheet.project} task={open?.task ?? null} meId={data.me} onClose={() => setSheet(null)} />
            ) : null}
        </Screen>
    );
}

const makeStyles = (theme: Theme) => ({
    content: { paddingHorizontal: theme.spacing.lg, paddingTop: theme.spacing.lg, paddingBottom: theme.spacing.xxxl } satisfies ViewStyle,
});
