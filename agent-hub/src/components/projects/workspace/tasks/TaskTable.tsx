// The List view of the Tasks tab: a table of every task with a tick to finish
// it, its title, who has it, when it is due and its status (changed right there). A column heading
// sorts by that column; clicking it again turns the order around.

import { ArrowDown, ArrowUp } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ProjectTask, TaskStatus } from '@/api/queries/projectTasks';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_SM, TEXT_XS } from '@/ui/cx';
import type { useChatPeople } from '../chat/chatPeople';
import { Assignees } from './TaskRow';
import { LabelChip, TaskListTitle, TypeChip } from './TaskFields';
import { visibleLabels, workItemType } from './taskPlanning';
import TaskStatusSelect from './TaskStatusSelect';
import { formatDue, isOverdue, statusLabel } from './taskText';

type People = ReturnType<typeof useChatPeople>;
type TableSort = { column: 'title' | 'assignee' | 'due' | 'status'; down: boolean };

const STATUS_ORDER: Record<TaskStatus, number> = { todo: 0, doing: 1, done: 2 };

/** The tasks in the order a column asks for; ties keep the board's own order. */
function sortForTable(tasks: ProjectTask[], sort: TableSort, nameOf: (id: string) => string, locale: string): ProjectTask[] {
    const text = (a: string, b: string) => a.localeCompare(b, locale, { sensitivity: 'base' });
    const compare: Record<TableSort['column'], (a: ProjectTask, b: ProjectTask) => number> = {
        title: (a, b) => text(a.title, b.title),
        // Nobody and no date sort last, whichever way the column runs.
        assignee: (a, b) => text(a.assigneeIds[0] ? nameOf(a.assigneeIds[0]) : '￿', b.assigneeIds[0] ? nameOf(b.assigneeIds[0]) : '￿'),
        due: (a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
        status: (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status],
    };
    const by = compare[sort.column];
    return [...tasks].sort((a, b) => (sort.down ? by(b, a) : by(a, b)) || a.sortOrder - b.sortOrder);
}

function Heading({ column, label, sort, onSort, className }: { column: TableSort['column']; label: string; sort: TableSort; onSort: (sort: TableSort) => void; className?: string }) {
    const active = sort.column === column;
    const Arrow = active && sort.down ? ArrowDown : ArrowUp;
    return (
        <th scope="col" aria-sort={active ? (sort.down ? 'descending' : 'ascending') : 'none'} className={cx('px-3 py-2 text-left font-medium', className)}>
            <button type="button" onClick={() => onSort({ column, down: active ? !sort.down : false })}
                className={cx('inline-flex items-center gap-1 rounded-[var(--ui-radius-sm)] hover:text-[var(--ui-text)]', FOCUS_RING, active && 'text-[var(--ui-text)]')}>
                {label}<Arrow className={cx('size-3.5', !active && 'opacity-0')} aria-hidden="true" />
            </button>
        </th>
    );
}

function Row({ task, canEdit, people, selected, onOpen, onStatus, t, locale }: {
    task: ProjectTask; canEdit: boolean; people: People; selected: boolean; onOpen: () => void; onStatus: (status: TaskStatus) => void; t: TranslateFn; locale: string;
}) {
    const done = task.status === 'done';
    const title = task.title || t('project_tasks.untitled', 'Untitled task');
    const labels = visibleLabels(task.labels);
    return (
        <tr data-testid={`project-task-${task.id}`} aria-selected={selected || undefined}
            className={cx('border-t border-[var(--ui-border)] hover:bg-[var(--ui-bg-subtle)]', selected && 'bg-[var(--ui-bg-subtle)]')}>
            <td className="w-10 px-3 py-2 align-top">
                <input type="checkbox" checked={done} disabled={!canEdit} onChange={() => onStatus(done ? 'todo' : 'done')}
                    aria-label={t('project_frame.tasks.complete', 'Mark "{title}" as done', { title })} className={cx('size-4 accent-[var(--ui-primary)]', FOCUS_RING)} />
            </td>
            <td className="px-3 py-2">
                <TaskListTitle title={title} done={done} onOpen={onOpen}>
                    <TypeChip type={workItemType(task)} />
                    {labels.slice(0, 2).map(label => <LabelChip key={label} label={label} />)}
                </TaskListTitle>
            </td>
            <td className="px-3 py-2"><Assignees ids={task.assigneeIds} people={people} max={2} showName /></td>
            <td className={cx('wrap-anywhere px-3 py-2 tabular-nums', isOverdue(task.dueDate, task.status) ? 'font-medium text-[var(--ui-danger)]' : 'text-[var(--ui-text-muted)]')}>
                {task.dueDate ? formatDue(task.dueDate, locale) : ''}
            </td>
            <td className="px-1 py-0.5 text-[var(--ui-text-muted)]">
                {canEdit
                    ? <TaskStatusSelect value={task.status} title={title} onChange={onStatus} />
                    : <span className="wrap-anywhere px-2">{statusLabel(t, task.status)}</span>}
            </td>
        </tr>
    );
}

export default function TaskTable({ tasks, canEdit, people, selectedId, onOpen, onStatus }: {
    tasks: ProjectTask[]; canEdit: boolean; people: People; selectedId?: string | null;
    onOpen: (task: ProjectTask) => void; onStatus: (task: ProjectTask, status: TaskStatus) => void;
}) {
    const { t, locale } = useTranslation();
    const [sort, setSort] = useState<TableSort>({ column: 'due', down: false });
    const rows = useMemo(() => sortForTable(tasks, sort, id => people.nameOf(id) || '', locale), [tasks, sort, people, locale]);
    return (
        <div className="overflow-x-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
            <table className={cx('w-full min-w-[560px] table-fixed border-collapse', TEXT_SM)} data-testid="project-task-table">
                <caption className="sr-only">{t('project_tasks.title', 'Tasks')}</caption>
                <thead className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>
                    <tr>
                        <th scope="col" className="w-10 px-3 py-2"><span className="sr-only">{t('project_tasks.status_done', 'Done')}</span></th>
                        <Heading column="title" label={t('project_work.tasks.col_title', 'Title')} sort={sort} onSort={setSort} />
                        <Heading column="assignee" label={t('project_tasks.filter_assignee', 'Assignee')} sort={sort} onSort={setSort} className="w-32 lg:w-44" />
                        <Heading column="due" label={t('project_work.tasks.due', 'Due')} sort={sort} onSort={setSort} className="w-24" />
                        <Heading column="status" label={t('project_tasks.status_label', 'Status')} sort={sort} onSort={setSort} className="w-28" />
                    </tr>
                </thead>
                <tbody>
                    {rows.map(task => (
                        <Row key={task.id} task={task} canEdit={canEdit} people={people} selected={task.id === selectedId} onOpen={() => onOpen(task)}
                            onStatus={status => onStatus(task, status)} t={t} locale={locale} />
                    ))}
                </tbody>
            </table>
        </div>
    );
}
