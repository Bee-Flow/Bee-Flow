// One task of "My tasks" opened beside the list, in the same drawer a project's Tasks tab uses (useTaskDialog): the
// reader stays in the overview. A link in the task (a document, a chat) still leaves for that project's own tab.

import { useEffect, useRef } from 'react';
import type { ProjectTask } from '@/api/queries/projectTasks';
import type { Project, ProjectRole } from '@/api/queries/projects';
import type { WorkspaceTabId, WorkspaceUser } from '../workspace/types';
import { useTaskDialog } from '../workspace/tasks/useTaskDialog';

export default function MyTaskDrawer({ project, task, currentUser, onClose, onOpenTab }: {
    project: Project;
    task: ProjectTask;
    currentUser: WorkspaceUser | null;
    onClose: () => void;
    onOpenTab: (tab: WorkspaceTabId, sub?: string | null) => void;
}) {
    const role: ProjectRole = project.archivedAt ? 'viewer' : (project.permission ?? project.role ?? 'viewer');
    const dialog = useTaskDialog({ projectId: project.id, project, role, currentUser, onOpenTab });
    const { openTask, openId } = dialog;
    const opened = useRef(false);
    // Closing unmounts this drawer (the overview drops its selection), so a newer copy of the same task only refreshes it.
    useEffect(() => { openTask(task); }, [openTask, task]);
    // The drawer was open and is shut now (Close, Escape, the task was deleted): the overview takes the selection back.
    useEffect(() => {
        if (openId) opened.current = true;
        else if (opened.current) { opened.current = false; onClose(); }
    }, [openId, onClose]);
    return dialog.dialog;
}
