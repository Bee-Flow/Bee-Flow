/**
 * Tasks — the project's own tasks (features/projectTasks), given to the
 * people on this project, named from its member list.
 */

import React from 'react';

import { useCurrentUser } from '@/core/auth/AuthProvider';
import { useTranslation } from '@/core/i18n';
import { ProjectTasksTab } from '@/features/projectTasks';

import { useProjectMembers } from '../hooks/queries';
import { taskPeople } from '../model/people';

export function TasksTab({ id }: { id: string }) {
    const t = useTranslation();
    const me = useCurrentUser();
    const members = useProjectMembers(id);
    return <ProjectTasksTab projectId={id} people={taskPeople(members.data, me?.id, t)} meId={me?.id} />;
}
