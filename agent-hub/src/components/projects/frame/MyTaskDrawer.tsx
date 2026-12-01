// One task of "My tasks" opened beside the list, or a new one being named, in the same drawer a project's Tasks tab
// uses (useTaskDialog): the reader stays in the overview, and the overview's address names the task. A link in the
// task (a document, a chat) still leaves for that project's own tab.

import { useEffect } from 'react';
import type { Project, ProjectRole } from '@/api/queries/projects';
import type { WorkspaceTabId, WorkspaceUser } from '../workspace/types';
import { useTaskDialog } from '../workspace/tasks/useTaskDialog';

export default function MyTaskDrawer({ project, taskId, currentUser, onGo, onOpenTab }: {
    project: Project;
    /** null: a new task in this project, mine from the start. */
    taskId: string | null;
    currentUser: WorkspaceUser | null;
    /** Another task (one just made), or null: the drawer is shut. */
    onGo: (taskId: string | null) => void;
    onOpenTab: (tab: WorkspaceTabId, sub?: string | null) => void;
}) {
    const role: ProjectRole = project.archivedAt ? 'viewer' : (project.permission ?? project.role ?? 'viewer');
    const me = currentUser?.id;
    const { dialog, openNew } = useTaskDialog({ projectId: project.id, project, role, currentUser, onOpenTab }, { route: { taskId, go: onGo }, onClose: () => { if (!taskId) onGo(null); } });
    useEffect(() => { if (!taskId) openNew(undefined, undefined, undefined, { assigneeIds: me ? [me] : [] }); }, [taskId, openNew, me]);
    return dialog;
}
