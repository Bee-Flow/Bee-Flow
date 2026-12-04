/**
 * The task sheet from My tasks: the same sheet as a project's Tasks tab, with
 * that project's people to give it to and my role there. A task I start here
 * is given to me, so it shows up in my list once made.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { taskPeople, useProjectMembers } from '@/features/projects';
import { TaskSheet, useProjectTasks, type ProjectTask, type TaskProject } from '@/features/projectTasks';

export interface MyTaskSheetProps {
    project: TaskProject;
    /** The task to open; null starts a new one. */
    task: ProjectTask | null;
    meId: string | undefined;
    onClose: () => void;
}

export function MyTaskSheet({ project, task, meId, onClose }: MyTaskSheetProps) {
    const t = useTranslation();
    const members = useProjectMembers(project.id);
    const board = useProjectTasks(project.id);
    return (
        <TaskSheet
            projectId={project.id}
            task={task}
            people={taskPeople(members.data, meId, t)}
            role={board.data?.role ?? null}
            meId={meId}
            visible
            onClose={onClose}
            defaults={meId ? { assigneeIds: [meId] } : undefined}
            subtitle={project.name}
        />
    );
}
