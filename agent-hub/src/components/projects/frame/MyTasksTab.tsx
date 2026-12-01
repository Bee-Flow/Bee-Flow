// "My tasks" on the Projects place: every open task assigned to me, across my projects, as a project's own Tasks tab
// shows them: a list, a board (./MyTasksBoard.tsx) or Planning, a timeline (./MyTasksPlanning.tsx). A toolbar narrows it (words, one project, only what is late);
// the list is grouped by project or by when it is due; every row and card says which project it belongs to. Ticking
// one completes it; the title opens it beside the list, and "Open project" goes to the project itself.

import { CalendarRange, CheckSquare, KanbanSquare, List } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { FilterChip } from '@/ui/FilterChip';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { cx, TEXT_SM } from '@/ui/cx';
import { SearchField, Select } from '@/ui/fields';
import { logger } from '@/utils/logger';
import scopedStorage from '@/utils/scopedStorage';
import { TaskGone } from '../workspace/tasks/TasksTab';
import type { WorkspaceTabId, WorkspaceUser } from '../workspace/types';
import { GhostButton, Notice } from '../workspace/workspaceUi';
import MyTaskDrawer from './MyTaskDrawer';
import MyTaskGroups, { readOnlyIn } from './MyTaskGroups';
import MyTasksBoard from './MyTasksBoard';
import MyTasksPlanning from './MyTasksPlanning';
import NewMyTask from './NewMyTask';
import {
    collectMyTasks, filterMyTasks, groupMyTasks, NO_MY_TASKS_FILTERS, type MyTask, type MyTasksFilters, type MyTasksGrouping,
} from './myTasksModel';
import type { ProjectFacts } from './projectFacts';

type View = 'list' | 'board' | 'planning';
const VIEWS: readonly View[] = ['list', 'board', 'planning'];
const VIEW_KEY = 'myTasksView';

/** The view the reader used last; the list until they chose. */
function useStoredView(): [View, (next: View) => void] {
    const [view, setView] = useState<View>(() => {
        try { const saved = scopedStorage.getItem(VIEW_KEY); return saved === 'board' || saved === 'planning' ? saved : 'list'; } catch { return 'list'; }
    });
    const change = (next: View) => {
        setView(next);
        try { scopedStorage.setItem(VIEW_KEY, next); } catch (err) { logger.debug('the choice just does not outlive the page', err); }
    };
    return [view, change];
}

function Toolbar({ filters, set, grouping, setGrouping, view, setView, projects, trailing }: {
    filters: MyTasksFilters; set: (patch: Partial<MyTasksFilters>) => void;
    grouping: MyTasksGrouping; setGrouping: (grouping: MyTasksGrouping) => void;
    view: View; setView: (view: View) => void; projects: Project[];
    /** The tab's one action ("New task"), at the right end. */
    trailing?: React.ReactNode;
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
            <span className="ml-auto flex flex-wrap items-center gap-2">
                {view === 'list' && (
                    <SegmentedControl label={t('project_frame.my_tasks.group_by', 'Group by')} value={grouping} onChange={setGrouping}
                        options={[
                            { id: 'project', label: t('project_frame.my_tasks.by_project', 'Project') },
                            { id: 'due', label: t('project_frame.my_tasks.by_due', 'Due date') },
                        ]} />
                )}
                <SegmentedControl label={t('project_frame.my_tasks.view', 'View')} value={view} onChange={setView} iconOnly
                    options={[
                        { id: 'list', label: t('project_frame.my_tasks.view_list', 'List'), icon: List },
                        { id: 'board', label: t('project_frame.my_tasks.view_board', 'Board'), icon: KanbanSquare },
                        { id: 'planning', label: t('project_tasks.planning', 'Planning'), icon: CalendarRange },
                    ]} />
                {trailing}
            </span>
        </div>
    );
}

/** Where My tasks is: the view it shows and the task open in it, as its address says (`''`, `board`, `list/<task>`). */
function useMyTasksPlace(place: string, onPlace: (sub: string) => void) {
    const [stored, storeView] = useStoredView();
    const [first, taskId = null] = place.split('/');
    const view: View = VIEWS.includes(first as View) ? first as View : stored;
    return {
        view, taskId,
        setView: (next: View) => { storeView(next); onPlace(next); },
        openTask: (id: string | null) => onPlace(id ? `${view}/${id}` : view),
    };
}

/** Some projects' tasks could not be read: said, with a way to try again, so a short list is not taken for all of it. */
function FailedProjects({ projects, facts }: { projects: Project[]; facts: Record<string, ProjectFacts> }) {
    const { t } = useTranslation();
    const failed = projects.filter((p) => facts[p.id]?.tasksFailed);
    if (failed.length === 0) return null;
    return (
        <Notice tone="error" role="alert" testId="my-tasks-failed"
            action={<GhostButton onClick={() => failed.forEach((p) => facts[p.id]?.retryTasks?.())}>{t('project_home.retry', 'Try again')}</GhostButton>}>
            {failed.length === 1
                ? t('project_flow.my_tasks.failed_one', 'The tasks of {name} could not be loaded.', { name: failed[0].name })
                : t('project_flow.my_tasks.failed_other', 'The tasks of {count} projects could not be loaded.', { count: failed.length })}
        </Notice>
    );
}

function NoMatch({ onClear }: { onClear: () => void }) {
    const { t } = useTranslation();
    return (
        <div className={cx('flex items-center justify-between gap-3 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] px-3 py-2.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="my-tasks-no-match">
            <span>{t('project_frame.my_tasks.no_match', 'No task of yours matches this filter.')}</span>
            <Button size="sm" onClick={onClear}>{t('project_frame.my_tasks.show_all', 'Show all my tasks')}</Button>
        </div>
    );
}

interface MyTasksTabProps {
    projects: Project[];
    facts: Record<string, ProjectFacts>;
    currentUser: WorkspaceUser | null;
    /** The rest of the address after "my-tasks": the view, and the task open in it. */
    place: string;
    onPlace: (sub: string) => void;
    onOpenProject: (project: Project) => void;
    /** A link inside a task (a document, a chat) opens that project's tab. */
    onOpenProjectTab: (project: Project, tab: WorkspaceTabId, sub: string | null) => void;
}

/** My tasks in the shape each view needs. */
function useMyTasks(projects: Project[], facts: Record<string, ProjectFacts>) {
    const all = useMemo(() => collectMyTasks(projects, facts), [projects, facts]);
    // The board also has a Done column, and Planning shows what was done: my recently finished tasks are on them.
    const withDone = useMemo(() => collectMyTasks(projects, facts, true), [projects, facts]);
    const withTasks = useMemo(() => projects.filter((p) => all.some((item) => item.project.id === p.id)), [projects, all]);
    const pending = projects.some((p) => !p.archivedAt && !facts[p.id]?.myOpenTasks && !facts[p.id]?.tasksFailed);
    const known = projects.some((p) => facts[p.id]?.myOpenTasks);
    return { all, withDone, withTasks, pending, known };
}

/** The drawer: the task the address names, or a new one being named in a project. */
function useMyTaskDrawer({ currentUser, onOpenProjectTab }: MyTasksTabProps, withDone: MyTask[], taskId: string | null, go: (id: string | null) => void) {
    const [newIn, setNewIn] = useState<Project | null>(null);
    const open = taskId ? withDone.find((item) => item.task.id === taskId) : undefined;
    const project = open?.project ?? (taskId ? null : newIn);
    const onGo = (id: string | null) => {
        const made = newIn;
        setNewIn(null);
        if (id && project && !made && !withDone.some((item) => item.task.id === id)) { onOpenProjectTab(project, 'tasks', id); return; }
        if (id || taskId) go(id);
    };
    const drawer = project && (
        <MyTaskDrawer key={project.id} project={project} taskId={open?.task.id ?? null} currentUser={currentUser} onGo={onGo}
            onOpenTab={(tab, sub) => onOpenProjectTab(project, tab, sub ?? null)} />
    );
    return { drawer, selectedId: open?.task.id ?? null, startNew: (p: Project) => { if (taskId) go(null); setNewIn(p); } };
}

export default function MyTasksTab(props: MyTasksTabProps) {
    const { projects, facts, currentUser, place, onPlace, onOpenProject } = props;
    const { t } = useTranslation();
    const [filters, setFilters] = useState<MyTasksFilters>(NO_MY_TASKS_FILTERS);
    const [grouping, setGrouping] = useState<MyTasksGrouping>('project');
    const { view, taskId, setView, openTask: go } = useMyTasksPlace(place, onPlace);
    const { all, withDone, withTasks, pending, known } = useMyTasks(projects, facts);
    const shown = useMemo(() => filterMyTasks(all, filters), [all, filters]);
    const groups = useMemo(() => groupMyTasks(shown, grouping, t), [shown, grouping, t]);
    const { drawer, selectedId, startNew } = useMyTaskDrawer(props, withDone, taskId, go);
    const writable = projects.filter((p) => !readOnlyIn(p) && p.kind !== 'solution' && (!filters.projectId || p.id === filters.projectId));
    const newTask = <NewMyTask projects={writable} onNew={startNew} />;
    const openTask = (item: MyTask) => go(item.task.id);
    const failures = <FailedProjects projects={projects} facts={facts} />;

    if (!known && pending) return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_home.loading', 'Loading…')}</p>;
    if (all.length === 0 && (view === 'list' || withDone.length === 0)) {
        return (
            <div className="flex flex-col gap-4">
                {failures}
                {known || projects.length === 0 ? (
                    <EmptyState icon={CheckSquare} action={newTask}
                        message={t('project_flow.my_tasks.empty', 'No open tasks for you. A task you make for yourself, or one a colleague gives you, shows up here.')} />
                ) : null}
                {drawer}
            </div>
        );
    }
    let body: React.ReactNode;
    if (view === 'board') body = <MyTasksBoard items={filterMyTasks(withDone, filters)} currentUser={currentUser} onOpenTask={openTask} />;
    else if (view === 'planning') body = <MyTasksPlanning items={filterMyTasks(withDone, filters)} currentUser={currentUser} onOpenTask={openTask} />;
    else if (groups.length === 0) body = <NoMatch onClear={() => setFilters(NO_MY_TASKS_FILTERS)} />;
    else body = <MyTaskGroups groups={groups} showProject={grouping !== 'project'} selectedId={selectedId} onOpenTask={openTask} onOpenProject={onOpenProject} />;
    return (
        <div className="flex flex-col gap-4">
            <Toolbar filters={filters} set={(patch) => setFilters((prev) => ({ ...prev, ...patch }))} grouping={grouping} setGrouping={setGrouping}
                view={view} setView={setView} projects={withTasks} trailing={newTask} />
            {failures}
            {taskId && !selectedId && !pending && <TaskGone onBack={() => go(null)} />}
            {body}
            {drawer}
        </div>
    );
}
