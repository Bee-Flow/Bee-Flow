// "My tasks" as a board (./MyTasksTab.tsx): the same board a project's Tasks tab has (To do, In progress, Done), with
// every task of mine across my projects on it. Each card names its project; dragging a card, or its "Move to" menu,
// changes its status in its own project. A card of a project I may only read stays where it is.

import { useMemo } from 'react';
import type { ProjectTask } from '@/api/queries/projectTasks';
import { useUpdateAnyTask } from '@/api/queries/projectTasks';
import type { Project } from '@/api/queries/projects';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { buildChatPeople } from '../workspace/chat/chatPeople';
import { projectErrorText } from '../workspace/projectErrorText';
import TaskBoard from '../workspace/tasks/TaskBoard';
import type { WorkspaceUser } from '../workspace/types';
import { ProjectChip, readOnlyIn } from './MyTaskGroups';
import type { MyTask } from './myTasksModel';

export default function MyTasksBoard({ items, currentUser, onOpenTask }: {
    items: MyTask[];
    currentUser: WorkspaceUser | null;
    onOpenTask: (item: MyTask) => void;
}) {
    const { t } = useTranslation();
    const update = useUpdateAnyTask();
    const byId = useMemo(() => new Map(items.map((item) => [item.task.id, item])), [items]);
    const tasks = useMemo(() => items.map((item) => item.task), [items]);
    // Every task here is mine; the people of each project are not needed to show that.
    const people = useMemo(() => buildChatPeople(undefined, currentUser), [currentUser]);
    const projectOf = (task: ProjectTask): Project | undefined => byId.get(task.id)?.project;
    return (
        <div data-testid="my-tasks-board">
            <TaskBoard tasks={tasks} canEdit people={people}
                onOpen={(task) => { const item = byId.get(task.id); if (item) onOpenTask(item); }}
                // A place in a column is a project's own order: across projects a move only changes the status.
                onMove={(task, status) => {
                    const project = projectOf(task);
                    if (!project || status === task.status) return;
                    update.mutate({ projectId: project.id, id: task.id, patch: { status } }, { onError: (failure) => toast.error(projectErrorText(t, failure)) });
                }}
                canEditTask={(task) => { const project = projectOf(task); return !!project && !readOnlyIn(project); }}
                cardBadge={(task) => { const project = projectOf(task); return project ? <ProjectChip project={project} /> : null; }} />
        </div>
    );
}
