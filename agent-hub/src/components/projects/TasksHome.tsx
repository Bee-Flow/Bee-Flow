// Tasks: my work in one place. "My work" (what is due this week, the meetings coming up, what waits for my decision)
// on top, then every open task assigned to me across my projects as a list, a board or a planning
// (./frame/MyTasksTab.tsx). Its address is /app/tasks[/<view>[/<task>]]; it used to be a tab of Projects.

import { useMemo, useState } from 'react';
import type { Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { collectMyTasks } from './frame/myTasksModel';
import MyTasksTab from './frame/MyTasksTab';
import MyWorkStrip from './frame/MyWorkStrip';
import { useProjectFacts } from './frame/projectFacts';
import { RequireTier } from './workspace/studioParts';
import { toWorkspaceUser, type AppUserLike } from './workspace/types';

export interface TasksHomeProps {
    projects: Project[];
    user: AppUserLike | null;
    onSelectProject: (project: Project) => void;
    /** Opens a project on one of its tabs, e.g. a task's own page. Absent: the project's overview. */
    onOpenProjectTab?: (project: Project, tab: string, sub: string | null) => void;
    /** The rest of the address after /app/tasks: the view, and the task open in it. Absent: this page keeps it itself. */
    place?: string;
    /** Go to a place in Tasks. */
    onPlace?: (sub: string) => void;
}

/** The place on this page: the address when the host keeps one, else this page's own state. */
function usePlace({ place, onPlace }: Pick<TasksHomeProps, 'place' | 'onPlace'>): [string, (sub: string) => void] {
    const [own, setOwn] = useState('');
    return onPlace ? [place ?? '', onPlace] : [own, setOwn];
}

function TasksHomeInner({ projects, user, onSelectProject, onOpenProjectTab, place, onPlace }: TasksHomeProps) {
    const { t } = useTranslation();
    const [at, goTo] = usePlace({ place, onPlace });
    const list = useMemo(() => (Array.isArray(projects) ? projects : []), [projects]);
    const facts = useProjectFacts(list, user?.id);
    const open = useMemo(() => collectMyTasks(list, facts), [list, facts]);
    const ready = !list.some((p) => !p.archivedAt && !facts[p.id]?.myOpenTasks && !facts[p.id]?.tasksFailed);
    return (
        <div className="h-full bg-[var(--ui-bg-surface)]" data-testid="tasks-home">
            <LibraryPage header={<PageHeader title={t('my_work.title', 'Tasks')} />}>
                <MyWorkStrip tasks={open} tasksReady={ready} onOpenTask={(item) => goTo(`${at.split('/')[0] || 'list'}/${item.task.id}`)} />
                <MyTasksTab projects={list} facts={facts} currentUser={toWorkspaceUser(user)} place={at} onPlace={goTo} onOpenProject={onSelectProject}
                    onOpenProjectTab={(project, tab, sub) => (onOpenProjectTab ? onOpenProjectTab(project, tab, sub) : onSelectProject(project))} />
            </LibraryPage>
        </div>
    );
}

/** Licence-gated like the projects they come from: without the `projects` feature the upgrade panel shows instead. */
export default function TasksHome(props: TasksHomeProps) {
    return (
        <RequireTier feature="projects">
            <TasksHomeInner {...props} />
        </RequireTier>
    );
}
