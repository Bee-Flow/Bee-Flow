/**
 * The names the web's task modules import from its API layer, answered by the
 * phone's own types: the generated copies in ../mirror point their
 * `@/api/queries/...` imports here.
 */

import type { ProjectTask } from './types';

export type { ChecklistItem, ProjectTask, TaskPriority, TaskStatus, TaskProject as Project } from './types';

/** What is known about one project's tasks of mine. */
export interface ProjectFacts {
    /** My open tasks there, when known. */
    myOpenTasks: ProjectTask[] | null;
    /** Every task of mine there, the recently finished ones too, when known. */
    myTasks?: ProjectTask[] | null;
}
