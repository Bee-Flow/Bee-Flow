// One open task of mine, as a checkable row: ticking it completes the task
// (the board's own update, so the board and the counts follow at once).
// Used by the Overview's "My open tasks" and the Projects place's "My tasks".

import { CalendarDays } from 'lucide-react';
import { useUpdateTask, type ProjectTask } from '@/api/queries/projectTasks';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { formatDue, isOverdue } from '../workspace/tasks/taskText';

export default function TaskCheckRow({ projectId, task, onOpen, readOnly = false }: {
    projectId: string; task: ProjectTask; onOpen: () => void; readOnly?: boolean;
}) {
    const { t, locale } = useTranslation();
    const update = useUpdateTask(projectId);
    const done = task.status === 'done';
    const overdue = isOverdue(task.dueDate, task.status);
    return (
        <li className="flex items-start gap-2 py-1" data-testid={`my-task-${task.id}`}>
            <input
                type="checkbox"
                checked={done}
                disabled={readOnly || update.isPending}
                onChange={() => update.mutate({ id: task.id, patch: { status: done ? 'todo' : 'done' } })}
                aria-label={t('project_frame.tasks.complete', 'Mark "{title}" as done', { title: task.title })}
                className={cx('mt-0.5 size-4 shrink-0 accent-[var(--ui-primary)]', FOCUS_RING)}
            />
            <button type="button" onClick={onOpen} className={cx('min-w-0 flex-1 rounded text-left', FOCUS_RING)}>
                <span className={cx('block truncate text-[var(--ui-text)]', TEXT_SM, done && 'line-through text-[var(--ui-text-muted)]')}>{task.title}</span>
                {task.dueDate && (
                    <span className={cx('flex items-center gap-1', TEXT_XS, overdue ? 'font-medium text-[var(--ui-danger)]' : 'text-[var(--ui-text-muted)]')}>
                        <CalendarDays className="size-3" aria-hidden="true" />
                        {overdue
                            ? t('project_home.task_overdue', 'Overdue · {date}', { date: formatDue(task.dueDate, locale) })
                            : t('project_home.task_due', 'Due {date}', { date: formatDue(task.dueDate, locale) })}
                    </span>
                )}
            </button>
        </li>
    );
}
