/**
 * What narrows My tasks: words, one project, only what is late; how the list
 * is laid out (by project or by due date) or the board by status; and New
 * task, which asks for the project when there is more than one to choose.
 */

import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import type { MyTasksFilters, MyTasksGrouping, TaskProject } from '@/features/projectTasks';
import { ActionMenu, Button, Chip, Icon, SearchField, Segmented } from '@/shared/ui';

export type MyTasksView = 'list' | 'board';

export interface MyTasksToolbarProps {
    filters: MyTasksFilters;
    set: (patch: Partial<MyTasksFilters>) => void;
    grouping: MyTasksGrouping;
    setGrouping: (next: MyTasksGrouping) => void;
    view: MyTasksView;
    setView: (next: MyTasksView) => void;
    /** The projects that hold a task of mine: what the project filter offers. */
    projects: readonly TaskProject[];
}

function ProjectFilter({ projects, value, onChange }: { projects: readonly TaskProject[]; value: string; onChange: (id: string) => void }) {
    const t = useTranslation();
    const [open, setOpen] = useState(false);
    const all = t('project_frame.my_tasks.all_projects', 'All projects');
    const chosen = projects.find((p) => p.id === value);
    return (
        <>
            <Chip
                label={chosen?.name ?? all}
                selected={Boolean(chosen)}
                icon={<Icon name="ChevronDown" size={14} />}
                onPress={() => setOpen(true)}
                testID="my-tasks-project"
            />
            <ActionMenu
                visible={open}
                onClose={() => setOpen(false)}
                title={t('project_frame.my_tasks.project_filter', 'Project')}
                items={[{ id: '', name: all }, ...projects].map((p) => ({ id: p.id || 'all', label: p.name, selected: p.id === value, onPress: () => onChange(p.id) }))}
            />
        </>
    );
}

export function MyTasksToolbar({ filters, set, grouping, setGrouping, view, setView, projects }: MyTasksToolbarProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.bar}>
            <SearchField value={filters.search} onChangeText={(search) => set({ search })} placeholder={t('project_frame.my_tasks.search', 'Filter tasks…')} />
            <View style={styles.row}>
                <ProjectFilter projects={projects} value={filters.projectId} onChange={(projectId) => set({ projectId })} />
                <Chip
                    label={t('project_frame.my_tasks.overdue_only', 'Overdue only')}
                    selected={filters.overdueOnly}
                    onPress={() => set({ overdueOnly: !filters.overdueOnly })}
                    testID="my-tasks-overdue"
                />
            </View>
            <View style={styles.row}>
                <Segmented<MyTasksView>
                    accessibilityLabel={t('project_tasks.view', 'View')}
                    value={view}
                    onChange={setView}
                    options={[
                        { value: 'list', label: t('project_tasks.view_list', 'List') },
                        { value: 'board', label: t('project_tasks.view_board', 'Board') },
                    ]}
                />
                {view === 'list' ? (
                    <Segmented<MyTasksGrouping>
                        accessibilityLabel={t('project_frame.my_tasks.group_by', 'Group by')}
                        value={grouping}
                        onChange={setGrouping}
                        options={[
                            { value: 'project', label: t('project_frame.my_tasks.by_project', 'Project') },
                            { value: 'due', label: t('project_frame.my_tasks.by_due', 'Due date') },
                        ]}
                    />
                ) : null}
            </View>
        </View>
    );
}

/** New task: straight into the one project there is, or a choice between them. */
export function NewMyTask({ projects, onNew }: { projects: readonly TaskProject[]; onNew: (project: TaskProject) => void }) {
    const t = useTranslation();
    const [choosing, setChoosing] = useState(false);
    if (projects.length === 0) return null;
    const only = projects.length === 1 ? projects[0] : null;
    return (
        <>
            <Button
                label={t('project_tasks.new', 'New task')}
                iconName="Plus"
                size="sm"
                onPress={() => (only ? onNew(only) : setChoosing(true))}
                testID="my-tasks-new"
            />
            <ActionMenu
                visible={choosing}
                onClose={() => setChoosing(false)}
                title={t('project_flow.my_tasks.new_in', 'In which project?')}
                items={projects.map((p) => ({ id: p.id, label: p.name, onPress: () => onNew(p) }))}
            />
        </>
    );
}

const makeStyles = (theme: Theme) => ({
    bar: { gap: theme.spacing.sm } satisfies ViewStyle,
    row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing.sm } satisfies ViewStyle,
});
