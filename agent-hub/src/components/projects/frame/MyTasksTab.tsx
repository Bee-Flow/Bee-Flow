// "My tasks" on the Projects place: every open task assigned to me, grouped by
// project, earliest due date first. Ticking one completes it; the title opens
// it in its project.

import { CheckSquare } from 'lucide-react';
import type { Project } from '@/api/queries/projects';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { cx, TEXT_SM } from '@/ui/cx';
import type { ProjectFacts } from './projectFacts';
import TaskCheckRow from './TaskCheckRow';

export default function MyTasksTab({ projects, facts, onOpenTask }: {
    projects: Project[];
    facts: Record<string, ProjectFacts>;
    onOpenTask: (project: Project, taskId: string | null) => void;
}) {
    const { t } = useTranslation();
    const groups = projects
        .map((p) => ({ project: p, tasks: [...(facts[p.id]?.myOpenTasks || [])].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999')) }))
        .filter((g) => g.tasks.length > 0);
    const known = projects.some((p) => facts[p.id]?.myOpenTasks);
    if (!known && projects.length > 0) return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('project_home.loading', 'Loading…')}</p>;
    if (groups.length === 0) {
        return <EmptyState icon={CheckSquare} message={t('project_frame.my_tasks.empty', 'No open tasks are assigned to you. Tasks live in projects; when someone gives you one, it shows up here.')} />;
    }
    return (
        <div className="flex flex-col gap-6" data-testid="my-tasks">
            {groups.map(({ project, tasks }) => (
                <section key={project.id} className="flex flex-col gap-1" data-testid={`my-tasks-${project.id}`}>
                    <h2 className="m-0">
                        <Button variant="ghost" size="sm" className="-ml-3 font-semibold" onClick={() => onOpenTask(project, null)}>{project.name}</Button>
                    </h2>
                    <ul className="m-0 list-none p-0">
                        {tasks.map((task) => (
                            <TaskCheckRow key={task.id} projectId={project.id} task={task}
                                readOnly={project.permission === 'viewer' || project.role === 'viewer'} onOpen={() => onOpenTask(project, task.id)} />
                        ))}
                    </ul>
                </section>
            ))}
        </div>
    );
}
