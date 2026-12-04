/**
 * Tasks inside team projects: one project's Tasks tab, the task sheet, the
 * reads that several projects' lists share, and the My tasks model. Import
 * from '@/features/projectTasks'.
 */

export { ProjectTasksTab } from './components/ProjectTasksTab';
export { dueText, TaskRow } from './components/TaskRow';
export { TaskSheet, type TaskSheetProps } from './components/TaskSheet';

export { useManyProjectTasks, useProjectTasks, type ProjectTasksState } from './hooks/queries';
export { useTickTask } from './hooks/useTickTask';

export { byStatus } from './model/board';
export {
    collectMyTasks,
    filterMyTasks,
    groupMyTasks,
    NO_MY_TASKS_FILTERS,
    type MyProjectTasks,
    type MyTask,
    type MyTasksFilters,
    type MyTasksGroup,
    type MyTasksGrouping,
} from './model/myTasks';
export { meetingsNextWeek, tasksDueSoon, type RawMeeting, type StripMeeting } from './model/myWork';
export { isMyTask, isOverdue, statusLabel } from './model/taskText';
export type { ProjectTask, TaskPerson, TaskProject, TaskRole } from './model/types';
