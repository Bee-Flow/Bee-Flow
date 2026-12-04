// A task's status as one control: the same choice in the task drawer and in every task list (a project's list,
// My tasks), so the status a row shows is also where it is changed. A reader who may not change it sees the word.

import { TASK_STATUSES, type TaskStatus } from '@/api/queries/projectTasks';
import useTranslation from '@/hooks/useTranslation';
import { SelectField } from '../workspaceUi';
import { statusLabel } from './taskText';

export const TASK_SELECT_CLASS = 'h-8 min-w-0 rounded-[var(--ui-radius-md)] border-0 bg-transparent pl-2 pr-6 text-[length:var(--ui-text-sm)] text-[var(--ui-text)] appearance-none cursor-pointer '
    + 'hover:bg-[var(--ui-bg-subtle)] disabled:cursor-default disabled:hover:bg-transparent [&>option]:bg-[var(--ui-bg-surface)] [&>option]:text-[var(--ui-text)]';

export default function TaskStatusSelect({ id, value, onChange, disabled, title, className = '' }: {
    id?: string;
    value: TaskStatus;
    onChange: (status: TaskStatus) => void;
    disabled?: boolean;
    /** The task it belongs to, so a list of them reads "Status: <title>". */
    title?: string;
    className?: string;
}) {
    const { t } = useTranslation();
    const label = title ? t('project_work.tasks.status_of', 'Status: {title}', { title }) : t('project_tasks.status_label', 'Status');
    return (
        <SelectField id={id} aria-label={label} bare wrapperClassName="relative inline-block max-w-full" className={`${TASK_SELECT_CLASS} ${className}`.trim()}
            value={value} disabled={disabled} onChange={event => onChange(event.target.value as TaskStatus)} data-testid="task-status-select">
            {TASK_STATUSES.map(s => <option key={s} value={s}>{statusLabel(t, s)}</option>)}
        </SelectField>
    );
}
