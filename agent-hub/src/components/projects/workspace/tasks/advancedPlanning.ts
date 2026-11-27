// "Advanced planning": work item types (epic, story, user story), story
// points, parents, the hierarchy view, sprints and poker. They are the
// vocabulary of a software team, so a project shows none of them unless its
// owner turns them on in Project settings.
//
// A project that already plans this way keeps what it has: while the owner has
// not chosen (`advancedPlanning` is null), it counts as on when one of its
// tasks carries such a field. The server does the same once at start-up for
// what it can see; the labels older clients wrote (`bf:type:`, `bf:points:`,
// `bf:sprint:`) are only readable here.

import { createContext, useContext } from 'react';
import type { ProjectTask } from '@/api/queries/projectTasks';
import type { Project } from '@/api/queries/projects';
import { sprintName, storyPoints, workItemType } from './taskPlanning';

/** True under a project whose Tasks tab plans the advanced way. Off wherever nothing says otherwise. */
export const AdvancedPlanning = createContext(false);

export const useAdvancedPlanning = (): boolean => useContext(AdvancedPlanning);

/** Does this task carry something only advanced planning shows? */
export function usesAdvancedPlanning(task: ProjectTask): boolean {
    return workItemType(task) !== 'task' || !!task.parentTaskId || storyPoints(task) !== null || !!task.sprintId || !!sprintName(task);
}

/** The owner's choice; without one, on exactly when the project already plans this way. */
export function advancedPlanningOf(project: Pick<Project, 'advancedPlanning'> | null | undefined, tasks: readonly ProjectTask[] | undefined): boolean {
    if (typeof project?.advancedPlanning === 'boolean') return project.advancedPlanning;
    return !!tasks?.some(usesAdvancedPlanning);
}
