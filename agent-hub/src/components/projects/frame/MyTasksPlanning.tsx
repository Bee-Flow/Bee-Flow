// "My tasks" as Planning (./MyTasksTab.tsx): the timeline a project's Tasks tab has, with every task of mine across
// my projects on it. Each row names its project; dragging a bar changes the dates in the task's own project. A task
// of a project I may only read stays where it is. Dependencies are a project's own, so they are not drawn here.

import { useMemo } from 'react';
import type { ProjectTask } from '@/api/queries/projectTasks';
import { useUpdateAnyTask } from '@/api/queries/projectTasks';
import type { Project } from '@/api/queries/projects';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { buildChatPeople } from '../workspace/chat/chatPeople';
import { projectErrorText } from '../workspace/projectErrorText';
import TaskTimeline from '../workspace/tasks/TaskTimeline';
import TimelineControls, { useTimeline } from '../workspace/tasks/TimelineControls';
import type { WorkspaceUser } from '../workspace/types';
import { ProjectChip, readOnlyIn } from './MyTaskGroups';
import type { MyTask } from './myTasksModel';

export default function MyTasksPlanning({ items, currentUser, onOpenTask }: {
    items: MyTask[];
    currentUser: WorkspaceUser | null;
    onOpenTask: (item: MyTask) => void;
}) {
    const { t } = useTranslation();
    const update = useUpdateAnyTask();
    const timeline = useTimeline();
    const byId = useMemo(() => new Map(items.map((item) => [item.task.id, item])), [items]);
    const tasks = useMemo(() => items.map((item) => item.task), [items]);
    // Every task here is mine; the people of each project are not needed to show that.
    const people = useMemo(() => buildChatPeople(undefined, currentUser), [currentUser]);
    const projectOf = (task: ProjectTask): Project | undefined => byId.get(task.id)?.project;
    return (
        <section className="space-y-4 min-w-0" aria-label={t('project_tasks.planning', 'Planning')} data-testid="my-tasks-planning">
            <div className="flex flex-wrap items-center justify-end gap-2"><TimelineControls timeline={timeline} /></div>
            <TaskTimeline tasks={tasks} timeline={timeline} canEdit busy={update.isPending} people={people}
                onOpen={(task) => { const item = byId.get(task.id); if (item) onOpenTask(item); }}
                onDates={(task, dates) => {
                    const project = projectOf(task);
                    if (!project) return;
                    update.mutate({ projectId: project.id, id: task.id, patch: dates }, { onError: (failure) => toast.error(projectErrorText(t, failure)) });
                }}
                canEditTask={(task) => { const project = projectOf(task); return !!project && !readOnlyIn(project); }}
                badge={(task) => { const project = projectOf(task); return project ? <ProjectChip project={project} /> : null; }} />
        </section>
    );
}
