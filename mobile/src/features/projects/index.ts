/**
 * The projects feature's public surface: the list, one project, the list
 * query (and its invalidation) the chat details screen uses to file a
 * conversation, and the member names My tasks gives tasks to. Import from '@/features/projects'.
 */

export { ProjectDetailScreen } from './screens/ProjectDetailScreen';
export { ProjectsScreen } from './screens/ProjectsScreen';

export { invalidateProjectList, useProjectMembers, useProjects } from './hooks/queries';
export { taskPeople } from './model/people';
export type { Project } from './model/types';
