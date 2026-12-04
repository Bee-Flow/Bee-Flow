// The groups of "My tasks" (./MyTasksTab.tsx): per group a header (the project with its colour and a way into it, or
// a due group such as "Overdue") above a table in the look of a project's own task list (TaskTable): a tick to
// finish, the title with its priority and labels, the project, the due date and the status (changed right there). A task opens beside
// the list, in the same drawer a project uses.

import { ArrowRight } from 'lucide-react';
import type { Project } from '@/api/queries/projects';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { projectChipStyle, projectIcon, projectTileStyle } from '../workspace/projectVisuals';
import { LabelChip, PriorityIcon, TaskListTitle } from '../workspace/tasks/TaskFields';
import TaskStatusSelect from '../workspace/tasks/TaskStatusSelect';
import { visibleLabels } from '../workspace/tasks/taskPlanning';
import { formatDue, isOverdue, statusLabel } from '../workspace/tasks/taskText';
import type { MyTask, MyTasksGroup } from './myTasksModel';
import { useTickTask } from './useTickTask';

export const readOnlyIn = (project: Project) => project.permission === 'viewer' || project.role === 'viewer' || !!project.archivedAt;

/** The project a task belongs to, in its own colour: in every row when the list is not grouped by project. */
export function ProjectChip({ project }: { project: Project }) {
    return (
        <span className={cx('inline-flex min-w-0 max-w-full items-start gap-1 rounded-[var(--ui-radius-sm)] px-1.5 py-0.5 font-medium', TEXT_XS)}
            style={projectChipStyle(project.color)} title={project.name} data-testid="my-task-project">
            <span aria-hidden="true">{projectIcon(project.icon)}</span>
            <span className="min-w-0 wrap-anywhere">{project.name}</span>
        </span>
    );
}

function Row({ item, showProject, selected, onOpen, t, locale }: {
    item: MyTask; showProject: boolean; selected: boolean; onOpen: () => void; t: TranslateFn; locale: string;
}) {
    const { task, project } = item;
    const { tick, setStatus, busy } = useTickTask(project.id, task);
    const done = task.status === 'done';
    const title = task.title || t('project_tasks.untitled', 'Untitled task');
    const overdue = isOverdue(task.dueDate, task.status);
    const labels = visibleLabels(task.labels);
    return (
        <tr data-testid={`my-task-${task.id}`} aria-selected={selected || undefined}
            className={cx('border-t border-[var(--ui-border)] first:border-t-0 hover:bg-[var(--ui-bg-subtle)]', selected && 'bg-[var(--ui-bg-subtle)]')}>
            <td className="px-3 py-2 align-top">
                <input type="checkbox" checked={done} disabled={readOnlyIn(project) || busy}
                    onChange={tick}
                    aria-label={t('project_frame.tasks.complete', 'Mark "{title}" as done', { title })}
                    className={cx('mt-0.5 size-4 accent-[var(--ui-primary)]', FOCUS_RING)} />
            </td>
            <td className="px-3 py-2">
                <TaskListTitle title={title} done={done} onOpen={onOpen}>
                    <PriorityIcon priority={task.priority} />
                    {showProject && <ProjectChip project={project} />}
                    {labels.slice(0, 2).map((label) => <LabelChip key={label} label={label} />)}
                </TaskListTitle>
            </td>
            <td className={cx('px-3 py-2 align-top tabular-nums', overdue ? 'font-medium text-[var(--ui-danger)]' : 'text-[var(--ui-text-muted)]')}>
                {task.dueDate ? formatDue(task.dueDate, locale) : ''}
            </td>
            <td className="hidden px-1 py-0.5 align-top text-[var(--ui-text-muted)] md:table-cell">
                {readOnlyIn(project)
                    ? <span className="px-2">{statusLabel(t, task.status)}</span>
                    : <TaskStatusSelect value={task.status} title={title} disabled={busy} onChange={setStatus} />}
            </td>
        </tr>
    );
}

function GroupHeader({ group, onOpenProject, t }: { group: MyTasksGroup; onOpenProject: (project: Project) => void; t: TranslateFn }) {
    const count = <span className={cx('font-normal text-[var(--ui-text-muted)]', TEXT_SM)}>{group.items.length}</span>;
    if (!group.project) {
        return (
            <h2 className={cx('m-0 flex items-center gap-2 font-semibold', TEXT_SM, group.tone === 'danger' ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-text)]')}>
                {group.title}{count}
            </h2>
        );
    }
    const project = group.project;
    return (
        <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="grid shrink-0 place-items-center" style={projectTileStyle(project.color, 24)}>{projectIcon(project.icon)}</span>
            <h2 className={cx('m-0 flex min-w-0 flex-1 items-center gap-2 font-semibold text-[var(--ui-text)]', TEXT_SM)}>
                <span className="min-w-0 wrap-anywhere">{project.name}</span>{count}
            </h2>
            <Button variant="ghost" size="sm" onClick={() => onOpenProject(project)} data-testid={`my-tasks-open-${project.id}`}
                aria-label={t('project_frame.my_tasks.open_project_named', 'Open project {name}', { name: project.name })}>
                {t('project_frame.my_tasks.open_project', 'Open project')}<ArrowRight className="ml-1 size-3.5" aria-hidden="true" />
            </Button>
        </div>
    );
}

export default function MyTaskGroups({ groups, showProject, selectedId, onOpenTask, onOpenProject }: {
    groups: MyTasksGroup[];
    /** False while grouped by project: the header already names it. */
    showProject: boolean;
    selectedId: string | null;
    onOpenTask: (item: MyTask) => void;
    onOpenProject: (project: Project) => void;
}) {
    const { t, locale } = useTranslation();
    return (
        <div className="flex flex-col gap-6" data-testid="my-tasks">
            {groups.map((group) => (
                <section key={group.id} className="flex flex-col gap-2" data-testid={`my-tasks-${group.id}`} aria-label={group.title}>
                    <GroupHeader group={group} onOpenProject={onOpenProject} t={t} />
                    <div className="overflow-x-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
                        <table className={cx('w-full table-fixed border-collapse', TEXT_SM)}>
                            <caption className="sr-only">{group.title}</caption>
                            <colgroup>
                                <col className="w-10" />
                                <col />
                                <col className="w-20 md:w-24" />
                                <col className="hidden w-28 md:table-column" />
                            </colgroup>
                            <tbody>
                                {group.items.map((item) => (
                                    <Row key={item.task.id} item={item} showProject={showProject} selected={selectedId === item.task.id}
                                        onOpen={() => onOpenTask(item)} t={t} locale={locale} />
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            ))}
        </div>
    );
}
