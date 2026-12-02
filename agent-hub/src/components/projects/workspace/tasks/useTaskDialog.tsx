// The task drawer with what it needs around it, for the two places that open
// tasks: the Tasks tab (the drawer sits next to the board) and a chat or
// thread ("make a task from this", where it slides in over the chat).

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useDeleteTask, useProjectTasksQuery, type ProjectTask, type TaskLink } from '@/api/queries/projectTasks';
import Modal from '@/components/shared/Modal';
import useConfirm from '@/components/shared/useConfirm';
import { toast } from '@/components/shared/Toast';
import { useTranslation } from '@/hooks/useTranslation';
import { useViewport } from '@/hooks/useViewport';
import { projectErrorText } from '../projectErrorText';
import { canEditProject, type WorkspaceTabId, type WorkspaceTabProps } from '../types';
import { AdvancedPlanning, advancedPlanningOf } from './advancedPlanning';
import { mayDeleteTask } from './DeleteTaskButton';
import TaskDrawer, { type NewTaskStart } from './TaskDrawer';
import { routeOfLink } from './taskLinks';

/** What a new work item starts as (the caret of "New task" under advanced planning, "Add child" in the hierarchy). */
export type NewTaskPreset = Pick<NewTaskStart, 'itemType' | 'parentTaskId' | 'assigneeIds'>;

/** Beside the board where that leaves room for it; on a narrower screen over its right edge, so no column is squeezed out. */
const PANEL = 'h-full w-[480px] max-w-full shrink-0 border-l border-[var(--ui-border)] '
    + 'max-[1599px]:absolute max-[1599px]:inset-y-0 max-[1599px]:right-0 max-[1599px]:z-20 max-[1599px]:shadow-[var(--ui-shadow-float)]';

interface Options {
    /** Labels already used in the project, offered while typing. */
    labelSuggestions?: string[];
    /** The host deletes (with Undo) instead of this hook asking first. */
    onDeleteTask?: (task: ProjectTask) => void;
    /** The host places `panel` next to its own content; without it the drawer opens over the page. */
    inline?: boolean;
    /** The drawer was shut, also one that was naming a new task. */
    onClose?: () => void;
    /** The host's address names the open task: opening one goes there, Back closes it, and a reload finds it again. */
    route?: { taskId: string | null; go: (taskId: string | null) => void };
}

/** Which task is open: the one the host's address names, or (without an address) the one this hook was asked for. */
function useOpenTask(route: Options['route']) {
    const [local, setLocal] = useState<string | null>(null);
    const [fresh, setFresh] = useState<NewTaskStart | null>(null);
    const taskId = route ? route.taskId : local;
    const latest = useRef({ taskId, route });
    useLayoutEffect(() => { latest.current = { taskId, route }; });
    const go = useCallback((next: string | null) => {
        if (next === latest.current.taskId) return;
        if (latest.current.route) latest.current.route.go(next);
        else setLocal(next);
    }, []);
    const openNew = useCallback((start: NewTaskStart) => { go(null); setFresh(start); }, [go]);
    const open = useCallback((next: string | null) => { setFresh(null); go(next); }, [go]);
    return { taskId, fresh: taskId ? null : fresh, openNew, open };
}

export function useTaskDialog(props: Pick<WorkspaceTabProps, 'projectId' | 'project' | 'role' | 'currentUser' | 'onOpenTab'>, options: Options = {}) {
    const { projectId, project, role, currentUser, onOpenTab } = props;
    const { t } = useTranslation();
    const { isMobile } = useViewport();
    const { confirm, confirmDialog } = useConfirm();
    const onClose = useRef(options.onClose);
    useLayoutEffect(() => { onClose.current = options.onClose; });
    const { taskId, fresh, openNew: openFresh, open } = useOpenTask(options.route);
    const { data, isFetching } = useProjectTasksQuery(projectId);
    const tasks = data?.tasks;
    const remove = useDeleteTask(projectId);
    const close = useCallback(() => { open(null); onClose.current?.(); }, [open]);
    const openNew = useCallback((links?: TaskLink[], title?: string, description?: string, preset?: NewTaskPreset) => openFresh({ links, title, description, ...preset }), [openFresh]);
    const openTask = useCallback((target: ProjectTask) => open(target.id), [open]);
    const canEdit = canEditProject(role);
    const task = taskId ? tasks?.find(item => item.id === taskId) || null : null;

    const onDelete = async (target: ProjectTask) => {
        if (options.onDeleteTask) { close(); options.onDeleteTask(target); return; }
        const ok = await confirm({
            title: t('project_tasks.delete_title', 'Delete this task?'),
            description: t('project_tasks.delete_body', 'It disappears for everyone in the project.'),
            confirmLabel: t('project_tasks.delete', 'Delete'),
            cancelLabel: t('project_content.cancel', 'Cancel'),
            destructive: true,
        });
        if (ok) remove.mutate(target.id, { onSuccess: close, onError: failure => toast.error(projectErrorText(t, failure)) });
    };
    const openLink = (link: TaskLink) => {
        const route = routeOfLink(link);
        // Another task opens in this same drawer; anything else leaves for its own tab.
        if (link.kind === 'task' && tasks?.some(item => item.id === link.id)) { open(link.id); return; }
        // With an address the way back is that address, with the task still open.
        if (!options.route) close();
        onOpenTab?.(route.tab as WorkspaceTabId, route.sub);
    };
    // The task was deleted (by a colleague, or just now): the drawer has nothing left to show.
    const missing = !!taskId && !!tasks && !isFetching && !task;
    const drawer = task || fresh ? (
        <AdvancedPlanning.Provider value={advancedPlanningOf(project, tasks)}>
            <TaskDrawer projectId={projectId} currentUser={currentUser} role={role} canEdit={canEdit} task={task} start={fresh ?? undefined}
                labelSuggestions={options.labelSuggestions} onClose={close} onCreated={created => open(created.id)}
                onDelete={task && mayDeleteTask(task, currentUser?.id || null, role === 'owner', canEdit) ? onDelete : undefined} onOpenLink={openLink} />
        </AdvancedPlanning.Provider>
    ) : null;
    const inline = !!options.inline && !isMobile;
    return {
        openNew,
        openTask,
        close,
        openId: task?.id ?? null,
        /** The address names a task the project does not have. */
        missing,
        /** The drawer as a column for the host's own layout (Tasks tab, desktop); null when it is closed or opens over the page. */
        panel: inline && drawer ? <aside className={PANEL} data-testid="task-drawer-column">{drawer}</aside> : null,
        dialog: (
            <>
                {!inline && drawer && (
                    <Modal open onClose={close} variant="bare" size="auto" placement="right" className="w-[480px] max-w-full">
                        <div className="h-full border-l border-[var(--ui-border)] shadow-[var(--ui-shadow-float)]">{drawer}</div>
                    </Modal>
                )}
                {confirmDialog}
            </>
        ),
    };
}
