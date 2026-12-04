// The Tasks tab of a project: what needs doing, who has it and when. A board
// you drag cards on, a list, or Planning (a calendar of the tasks), one switch.
// A task opens in a drawer next to the board and saves by itself.
// "New task" is one button; its caret turns the action items of a meeting
// into tasks.
//
// Work item types, story points, parents, the hierarchy, sprints and poker
// only exist under advanced planning (advancedPlanning.ts): without it none of
// those words appear here.

import { BookOpen, CheckSquare, ChevronDown, Layers3, Mic, Plus, User } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { markTaskDeleting } from '@/api/queries/pendingTaskDeletes';
import { useBoardActions, useProjectBoard } from '@/api/queries/projectBoard';
import {
    TASK_PRIORITIES, useDeleteTask, useProjectTasksQuery, useUpdateTask, type ProjectTask, type TaskStatus,
} from '@/api/queries/projectTasks';
import { toast } from '@/components/shared/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, PAGE_COLUMN } from '@/ui/cx';
import { EmptyState } from '@/ui/EmptyState';
import { Menu } from '@/ui/Menu';
import { logger } from '@/utils/logger';
import scopedStorage from '@/utils/scopedStorage';
import { useChatPeople } from '../chat/chatPeople';
import { projectErrorText } from '../projectErrorText';
import { canEditProject, type WorkspaceTabProps } from '../types';
import { GhostButton, Notice } from '../workspaceUi';
import { AdvancedPlanning, advancedPlanningOf } from './advancedPlanning';
import BoardSettings, { type BoardFocus } from './BoardSettings';
import { mayDeleteTask } from './DeleteTaskButton';
import HierarchyView from './HierarchyView';
import MeetingTasksDialog from './MeetingTasksDialog';
import TaskBoard from './TaskBoard';
import { allLabels, applyFilters, NO_FILTERS, type TaskFilters } from './taskFilters';
import { TasksSkeleton } from './TaskListView';
import TaskPlanning from './TaskPlanning';
import { childWorkItemType, workItemType } from './taskPlanning';
import TasksToolbar, { type TasksView } from './TasksToolbar';
import TaskTable from './TaskTable';
import { todayKey } from './taskText';
import { useTaskDialog, type NewTaskPreset } from './useTaskDialog';
import './projectTasks.css';

const VIEW_KEY = 'projectTasksView';
const VIEWS: readonly TasksView[] = ['board', 'list', 'planning', 'hierarchy'];

/** The view the reader used last; the board until they chose. The hierarchy only exists under advanced planning. */
function useStoredView(advanced: boolean): [TasksView, (next: TasksView) => void] {
    const [view, setView] = useState<TasksView>(() => {
        try { const saved = scopedStorage.getItem(VIEW_KEY); return VIEWS.includes(saved as TasksView) ? saved as TasksView : 'board'; } catch { return 'board'; }
    });
    const change = (next: TasksView) => {
        setView(next);
        try { scopedStorage.setItem(VIEW_KEY, next); } catch (err) { logger.debug('the choice just does not outlive the page', err); }
    };
    return [view === 'hierarchy' && !advanced ? 'board' : view, change];
}

function storedFilters(key: string): TaskFilters {
    try {
        const saved = JSON.parse(scopedStorage.getItem(key) || 'null');
        if (!saved || typeof saved !== 'object') return NO_FILTERS;
        return { who: typeof saved.who === 'string' ? saved.who : 'all',
            priority: ['all', ...TASK_PRIORITIES].includes(saved.priority) ? saved.priority : 'all',
            label: typeof saved.label === 'string' ? saved.label : '', overdueOnly: saved.overdueOnly === true };
    } catch { return NO_FILTERS; }
}

/** The filters of this reader in this project, kept between visits. What was typed in the search box is not: an old word would hide tasks. */
function useStoredFilters(projectId: string, me: string | null): [TaskFilters, (next: TaskFilters) => void] {
    const key = `projectTaskFilters:${projectId}:${me || ''}`;
    const [filters, setFilters] = useState<TaskFilters>(() => storedFilters(key));
    useEffect(() => { try { scopedStorage.setItem(key, JSON.stringify({ ...filters, search: undefined })); } catch (err) { logger.debug('optional preference', err); } }, [key, filters]);
    return [filters, setFilters];
}

/** Deleting with Undo: the task leaves the views at once, the real delete waits for the toast to expire. */
function useDeleteWithUndo(projectId: string, onError: (failure: unknown) => void) {
    const { t } = useTranslation();
    const { mutateAsync: remove } = useDeleteTask(projectId);
    return (task: ProjectTask) => {
        markTaskDeleting(task.id, true);
        toast.undoable({
            message: t('project_home.task_deleted', 'Task "{name}" deleted', { name: task.title || t('project_tasks.untitled', 'Untitled task') }),
            undoLabel: t('project_home.undo', 'Undo'),
            onUndo: () => markTaskDeleting(task.id, false),
            // A promise: the tab may be gone by the time the toast expires.
            onExpire: () => { void remove(task.id).catch(onError).finally(() => markTaskDeleting(task.id, false)); },
        });
    };
}

/** "New task", and behind its caret the other ways to make tasks. */
function NewTask({ advanced, onNew, onFromMeeting }: { advanced: boolean; onNew: (preset?: NewTaskPreset) => void; onFromMeeting: () => void }) {
    const { t } = useTranslation();
    const more = [
        { id: 'from-meeting', label: t('project_work.tasks.from_meeting_items', 'From meeting action items…'), icon: Mic, onSelect: onFromMeeting },
        ...(advanced ? [
            { id: 'user-story', label: t('project_tasks.new_user_story', 'New user story'), icon: User, onSelect: () => onNew({ itemType: 'user-story' }) },
            { id: 'story', label: t('project_tasks.new_story', 'New story'), icon: BookOpen, onSelect: () => onNew({ itemType: 'story' }) },
            { id: 'epic', label: t('project_tasks.new_epic', 'New epic'), icon: Layers3, onSelect: () => onNew({ itemType: 'epic' }) },
        ] : []),
    ];
    return (
        <span className="inline-flex items-center gap-1" data-testid="new-task">
            <Button variant="primary" size="sm" icon={Plus} onClick={() => onNew()} data-testid="new-task-button">{t('project_tasks.new', 'New task')}</Button>
            <Menu label={t('project_work.tasks.more_ways', 'More ways to add tasks')} icon={ChevronDown} items={more} />
        </span>
    );
}

/** The address names a task that is not there (any more). */
export function TaskGone({ onBack }: { onBack: () => void }) {
    const { t } = useTranslation();
    return (
        <Notice testId="task-gone" action={<GhostButton onClick={onBack}>{t('project_flow.tasks.show_all', 'Show all tasks')}</GhostButton>}>
            {t('project_flow.tasks.gone', 'This task no longer exists, or you cannot see it.')}
        </Notice>
    );
}

function LoadProblems({ tasksFailed, boardFailed, onRetryTasks, onRetryBoard }: { tasksFailed: boolean; boardFailed: boolean; onRetryTasks: () => void; onRetryBoard: () => void }) {
    const { t } = useTranslation();
    if (tasksFailed) {
        return (
            <Notice tone="error" role="alert" action={<GhostButton onClick={onRetryTasks}>{t('project_chat.retry', 'Try again')}</GhostButton>}>
                {t('project_tasks.load_failed', 'Could not load the tasks of this project.')}
            </Notice>
        );
    }
    if (!boardFailed) return null;
    return (
        <Notice tone="error" role="alert" action={<GhostButton onClick={onRetryBoard}>{t('project_chat.retry', 'Try again')}</GhostButton>}>
            {t('project_tasks.board_failed', 'Could not load the board columns.')}
        </Notice>
    );
}

export default function TasksTab(props: WorkspaceTabProps) {
    const { projectId, project, role, currentUser } = props;
    const { t } = useTranslation();
    const canEdit = canEditProject(role);
    const me = currentUser?.id || null;
    const query = useProjectTasksQuery(projectId);
    const board = useProjectBoard(projectId);
    const boardActions = useBoardActions(projectId);
    const update = useUpdateTask(projectId);
    const people = useChatPeople(projectId, currentUser);
    const onError = (failure: unknown) => toast.error(projectErrorText(t, failure));
    const deleteTask = useDeleteWithUndo(projectId, onError);
    const all = useMemo(() => query.data?.tasks || [], [query.data]);
    const labels = useMemo(() => allLabels(all).filter(label => !label.startsWith('bf:')), [all]);
    const advanced = advancedPlanningOf(project, query.data?.tasks);
    const [view, changeView] = useStoredView(advanced);
    const [filters, setFilters] = useStoredFilters(projectId, me);
    // false: closed; true: open; a focus: open at that column's field (from a lane menu).
    const [configure, setConfigure] = useState<boolean | BoardFocus>(false);
    const [fromMeeting, setFromMeeting] = useState(false);
    const drawer = useTaskDialog(props, { labelSuggestions: labels, onDeleteTask: deleteTask, inline: true, route: { taskId: props.sub, go: props.onOpenSub } });
    const { openNew, openTask } = drawer;
    // "New task" from the project's Add menu lands here with the drawer open.
    const wantsNew = props.intent === 'create' && canEdit;
    useEffect(() => { if (wantsNew) openNew(); }, [wantsNew, openNew]);

    const shown = useMemo(() => {
        const needle = filters.search?.trim().toLocaleLowerCase();
        return applyFilters(all, filters, me, todayKey()).filter(task => !needle || `${task.title} ${task.description || ''}`.toLocaleLowerCase().includes(needle));
    }, [all, filters, me]);
    const setStatus = (task: ProjectTask, status: TaskStatus) => update.mutate({ id: task.id, patch: { status } }, { onError });
    const move = (task: ProjectTask, status: TaskStatus, beforeId: string | null, columnId?: string) => {
        if (columnId) boardActions.move.mutate({ taskId: task.id, columnId, beforeId }, { onError });
        else update.mutate({ id: task.id, patch: { status, beforeId } }, { onError });
    };
    const quickCreate = async (columnId: string, title: string) => {
        try { await boardActions.create.mutateAsync({ columnId, title }); } catch (failure) { onError(failure); throw failure; }
    };
    const mayDelete = (task: ProjectTask) => mayDeleteTask(task, me, role === 'owner', canEdit);

    // One state at a time under the toolbar: a problem, loading, an empty list, no match, or the view.
    // The board's empty lanes keep their "Add task"; planning works without tasks.
    const loading = query.isPending || (view === 'board' && board.isPending);
    const emptyList = !!query.data && all.length === 0 && view === 'list';
    const noMatch = !!query.data && all.length > 0 && shown.length === 0 && view !== 'planning';
    const ready = !!query.data && !emptyList && !noMatch;
    const newTask = canEdit ? <NewTask advanced={advanced} onNew={preset => openNew(undefined, undefined, undefined, preset)} onFromMeeting={() => setFromMeeting(true)} /> : undefined;

    return (
        <AdvancedPlanning.Provider value={advanced}>
            <div className="flex h-full min-h-0 flex-col" data-testid="project-tasks-tab">
                {/* The toolbar and the board keep the page column of the other tabs (the header's), not the whole width; a task opens beside it. */}
                <div className={cx('flex-none pb-1 pt-6 md:pt-8', PAGE_COLUMN)} data-testid="tasks-toolbar-row">
                    <TasksToolbar view={view} onView={changeView} advanced={advanced} showFilters={all.length > 0} filters={filters} onFilters={setFilters}
                        people={people} me={me} labels={labels} trailing={newTask}
                        onConfigureBoard={canEdit && board.data ? () => { changeView('board'); setConfigure(true); } : undefined} />
                </div>
                <div className="relative flex min-h-0 flex-1">
                    <div className="custom-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto">
                        <div className={cx('min-w-0 space-y-4 py-3', PAGE_COLUMN)} data-testid="tasks-body">
                            <LoadProblems tasksFailed={query.isError} boardFailed={view === 'board' && board.isError} onRetryTasks={() => query.refetch()} onRetryBoard={() => board.refetch()} />
                            {drawer.missing && <TaskGone onBack={drawer.close} />}
                            {loading && !query.isError && <TasksSkeleton />}
                            {emptyList && (
                                <EmptyState icon={CheckSquare} message={t('project_work.tasks.empty', 'Write down what needs doing, who has it and when it is due.')}
                                    example={t('project_work.tasks.empty_example', 'For example: "Have the furniture quote signed", for Ilse, due Friday.')}
                                    action={canEdit ? <Button variant="primary" icon={Plus} onClick={() => openNew()}>{t('project_tasks.new', 'New task')}</Button> : undefined}
                                    note={canEdit ? undefined : t('project_work.tasks.empty_viewer', 'Only editors can add tasks.')} />
                            )}
                            {noMatch && (
                                <div className="flex flex-col items-center gap-2 py-10 text-center" data-testid="tasks-no-match">
                                    <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('project_tasks.no_matches', 'No tasks match this filter.')}</p>
                                    <GhostButton onClick={() => setFilters(NO_FILTERS)}>{t('project_tasks.clear_filters', 'Clear filters')}</GhostButton>
                                </div>
                            )}
                            {ready && view === 'list' && <TaskTable tasks={shown} canEdit={canEdit} people={people} selectedId={drawer.openId} onOpen={openTask} onStatus={setStatus} />}
                            {ready && view === 'hierarchy' && <HierarchyView projectId={projectId} tasks={shown} canEdit={canEdit} people={people} onOpen={openTask}
                                onAddChild={parent => openNew(undefined, undefined, undefined, { itemType: childWorkItemType(workItemType(parent)) || undefined, parentTaskId: parent.id })}
                                onNewEpic={canEdit ? () => openNew(undefined, undefined, undefined, { itemType: 'epic' }) : undefined} />}
                            {query.data && view === 'planning' && <TaskPlanning projectId={projectId} tasks={shown} canEdit={canEdit} busy={update.isPending} people={people} advanced={advanced} onOpen={openTask}
                                onDependency={(task, predecessor) => update.mutate({ id: task.id, patch: { links: [...task.links.filter(link => !(link.kind === 'task' && link.id === predecessor.id)), { kind: 'task', id: predecessor.id, relation: 'depends_on' }] } }, { onError })}
                                onDates={(task, dates) => update.mutate({ id: task.id, patch: dates }, { onError })} />}
                            {ready && board.data && view === 'board' && <TaskBoard allTasks={all} columns={board.data.columns} assignments={board.data.assignments} onCreate={quickCreate}
                                onConfigure={canEdit ? focus => setConfigure(focus || true) : undefined} busy={boardActions.move.isPending} tasks={shown} canEdit={canEdit} people={people}
                                onOpen={openTask} onMove={move} onDelete={deleteTask} mayDelete={mayDelete} />}
                        </div>
                    </div>
                    {drawer.panel}
                </div>
            </div>
            {configure && board.data && <BoardSettings projectId={projectId} board={board.data} focus={configure === true ? undefined : configure} onClose={() => setConfigure(false)} />}
            {drawer.dialog}
            {fromMeeting && <MeetingTasksDialog projectId={projectId} currentUser={currentUser} onClose={() => setFromMeeting(false)} />}
        </AdvancedPlanning.Provider>
    );
}
