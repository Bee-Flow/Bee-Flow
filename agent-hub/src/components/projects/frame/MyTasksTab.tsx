// "My tasks" on the Projects place: every open task assigned to me, across my projects, in the look of a project's
// own task list. A toolbar narrows it (words, one project, only what is late) and groups it by project or by when it
// is due; every row says which project it belongs to. Ticking one completes it; the title opens it beside the list,
// and "Open project" goes to the project itself.

import { CheckSquare } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import type { Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { cx, TEXT_SM } from '@/ui/cx';
import { SearchField, Select } from '@/ui/fields';
import type { WorkspaceTabId, WorkspaceUser } from '../workspace/types';
import MyTaskDrawer from './MyTaskDrawer';
import MyTaskGroups from './MyTaskGroups';
import {
    collectMyTasks, filterMyTasks, groupMyTasks, NO_MY_TASKS_FILTERS, type MyTask, type MyTasksFilters, type MyTasksGrouping,
} from './myTasksModel';
import type { ProjectFacts } from './projectFacts';

function Toolbar({ filters, set, grouping, setGrouping, projects }: {
    filters: MyTasksFilters; set: (patch: Partial<MyTasksFilters>) => void;
    grouping: MyTasksGrouping; setGrouping: (grouping: MyTasksGrouping) => void; projects: Project[];
}) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap items-center gap-2" data-testid="my-tasks-toolbar">
            <SearchField value={filters.search} onChange={(search) => set({ search })} label={t('project_frame.my_tasks.search', 'Filter tasks…')}
                wrapperClassName="w-56 max-w-full" data-testid="my-tasks-search" />
            {projects.length > 1 && (
                <Select value={filters.projectId} onChange={(e) => set({ projectId: e.target.value })} aria-label={t('project_frame.my_tasks.project_filter', 'Project')}
                    data-testid="my-tasks-project-filter">
                    <option value="">{t('project_frame.my_tasks.all_projects', 'All projects')}</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
            )}
            <FilterChip label={t('project_frame.my_tasks.overdue_only', 'Overdue only')} selected={filters.overdueOnly} onChange={(overdueOnly) => set({ overdueOnly })} />
            <SegmentedControl className="ml-auto" label={t('project_frame.my_tasks.group_by', 'Group by')} value={grouping} onChange={setGrouping}
                options={[
                    { id: 'project', label: t('project_frame.my_tasks.by_project', 'Project') },
                    { id: 'due', label: t('project_frame.my_tasks.by_due', 'Due date') },
                ]} />
        </div>
    );
}

export default function MyTasksTab({ projects, facts, currentUser, onOpenProject, onOpenProjectTab }: {
    projects: Project[];
    facts: Record<string, ProjectFacts>;
    currentUser: WorkspaceUser | null;
    onOpenProject: (project: Project) => void;
    /** A link inside a task (a document, a chat) opens that project's tab. */
    onOpenProjectTab: (project: Project, tab: WorkspaceTabId, sub: string | null) => void;
}) {
    const { t } = useTranslation();
    const [filters, setFilters] = useState<MyTasksFilters>(NO_MY_TASKS_FILTERS);
    const [grouping, setGrouping] = useState<MyTasksGrouping>('project');
    const [selected, setSelected] = useState<{ projectId: string; taskId: string } | null>(null);
    const all = useMemo(() => collectMyTasks(projects, facts), [projects, facts]);
    const withTasks = useMemo(() => projects.filter((p) => all.some((item) => item.project.id === p.id)), [projects, all]);
    const shown = useMemo(() => filterMyTasks(all, filters), [all, filters]);
    const groups = useMemo(() => groupMyTasks(shown, grouping, t), [shown, grouping, t]);
    const open: MyTask | undefined = selected ? all.find((item) => item.task.id === selected.taskId && item.project.id === selected.projectId) : undefined;
    const close = useCallback(() => setSelected(null), []);
    const set = (patch: Partial<MyTasksFilters>) => setFilters((prev) => ({ ...prev, ...patch }));

    const known = projects.some((p) => facts[p.id]?.myOpenTasks);
    if (!known && projects.length > 0) return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_home.loading', 'Loading…')}</p>;
    if (all.length === 0) {
        return <EmptyState icon={CheckSquare} message={t('project_frame.my_tasks.empty', 'No open tasks are assigned to you. Tasks live in projects; when someone gives you one, it shows up here.')} />;
    }
    return (
        <div className="flex flex-col gap-4">
            <Toolbar filters={filters} set={set} grouping={grouping} setGrouping={setGrouping} projects={withTasks} />
            {groups.length === 0 ? (
                <div className={cx('flex items-center justify-between gap-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="my-tasks-no-match">
                    <span>{t('project_frame.my_tasks.no_match', 'No task of yours matches this filter.')}</span>
                    <Button size="sm" onClick={() => setFilters(NO_MY_TASKS_FILTERS)}>{t('project_frame.my_tasks.show_all', 'Show all my tasks')}</Button>
                </div>
            ) : (
                <MyTaskGroups groups={groups} showProject={grouping !== 'project'} selectedId={open?.task.id ?? null}
                    onOpenTask={(item) => setSelected({ projectId: item.project.id, taskId: item.task.id })} onOpenProject={onOpenProject} />
            )}
            {open && (
                <MyTaskDrawer key={`${open.project.id}:${open.task.id}`} project={open.project} task={open.task} currentUser={currentUser} onClose={close}
                    onOpenTab={(tab, sub) => onOpenProjectTab(open.project, tab, sub ?? null)} />
            )}
        </div>
    );
}
