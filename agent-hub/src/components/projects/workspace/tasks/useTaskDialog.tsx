// The task drawer with what it needs around it, for the two places that open
// tasks: the Tasks tab (the drawer sits next to the board) and a chat or
// thread ("make a task from this", where it slides in over the chat).

import { useCallback, useState } from 'react';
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
export type NewTaskPreset = Pick<NewTaskStart, 'itemType' | 'parentTaskId'>;

type Open = { taskId: string | null; start?: NewTaskStart } | null;

interface Options {
    /** Labels already used in the project, offered while typing. */
    labelSuggestions?: string[];
    /** The host deletes (with Undo) instead of this hook asking first. */
    onDeleteTask?: (task: ProjectTask) => void;
    /** The host places `panel` next to its own content; without it the drawer opens over the page. */
    inline?: boolean;
}

export function useTaskDialog(props: Pick<WorkspaceTabProps, 'projectId' | 'project' | 'role' | 'currentUser' | 'onOpenTab'>, options: Options = {}) {
    const { projectId, project, role, currentUser, onOpenTab } = props;
    const { t } = useTranslation();
    const { isMobile } = useViewport();
    const { confirm, confirmDialog } = useConfirm();
    const [open, setOpen] = useState<Open>(null);
    const tasks = useProjectTasksQuery(projectId).data?.tasks;
    const remove = useDeleteTask(projectId);
    const close = useCallback(() => setOpen(null), []);
    const openNew = useCallback((links?: TaskLink[], title?: string, description?: string, preset?: NewTaskPreset) => setOpen({ taskId: null, start: { links, title, description, ...preset } }), []);
    const openTask = useCallback((target: ProjectTask) => setOpen({ taskId: target.id }), []);
    const canEdit = canEditProject(role);
    const task = open?.taskId ? tasks?.find(item => item.id === open.taskId) || null : null;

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
        if (link.kind === 'task' && tasks?.some(item => item.id === link.id)) { setOpen({ taskId: link.id }); return; }
        close();
        onOpenTab?.(route.tab as WorkspaceTabId, route.sub);
    };
    // The task was deleted (by a colleague, or just now): the drawer has nothing left to show.
    const gone = !!open?.taskId && !!tasks && !task;
    const shown = !!open && !gone && (open.taskId === null || !!task);
    const drawer = shown ? (
        <AdvancedPlanning.Provider value={advancedPlanningOf(project, tasks)}>
            <TaskDrawer projectId={projectId} currentUser={currentUser} role={role} canEdit={canEdit} task={task} start={open?.start}
                labelSuggestions={options.labelSuggestions} onClose={close} onCreated={created => setOpen({ taskId: created.id })}
                onDelete={task && mayDeleteTask(task, currentUser?.id || null, role === 'owner', canEdit) ? onDelete : undefined} onOpenLink={openLink} />
        </AdvancedPlanning.Provider>
    ) : null;
    const inline = !!options.inline && !isMobile;
    return {
        openNew,
        openTask,
        close,
        openId: shown ? open?.taskId ?? null : null,
        /** The drawer as a column for the host's own layout (Tasks tab, desktop); null when it is closed or opens over the page. */
        panel: inline && drawer ? <aside className="h-full w-[480px] max-w-full shrink-0 border-l border-[var(--ui-border)]" data-testid="task-drawer-column">{drawer}</aside> : null,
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
