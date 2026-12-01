// What a board card and a table row say about a task besides its title: the people on it, and
// the quiet facts (steps done, links, points under advanced planning, the due date, a microphone
// when it came from a meeting, the priority).

import { CalendarDays, Link2, ListChecks, Mic } from 'lucide-react';
import type { ProjectTask } from '@/api/queries/projectTasks';
import { useTranslation } from '@/hooks/useTranslation';
import type { useChatPeople } from '../chat/chatPeople';
import { Avatar } from '../workspaceUi';
import { PriorityIcon } from './TaskFields';
import { checklistProgress, dueState, formatDue } from './taskText';
import { storyPoints } from './taskPlanning';
import { useAdvancedPlanning } from './advancedPlanning';

type People = ReturnType<typeof useChatPeople>;

/**
 * Who has a task: their faces, with every name in the tooltip and for a screen reader.
 * `showName` adds the first name as text (the board card does this for a lone person).
 * Nobody: an invisible "Not assigned" for a screen reader, and an empty circle on hover.
 */
export function Assignees({ ids, people, max = 3, showName = false }: { ids: string[]; people: People; max?: number; showName?: boolean }) {
    const { t } = useTranslation();
    if (!ids.length) {
        return (
            <span className="inline-flex flex-none" data-testid="task-unassigned" title={t('project_tasks.not_assigned', 'Not assigned')}>
                <span className="w-6 h-6 rounded-full border border-dashed border-[var(--border-default)] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity" aria-hidden="true" />
                <span className="sr-only">{t('project_tasks.not_assigned', 'Not assigned')}</span>
            </span>
        );
    }
    const names = ids.map(id => people.nameOf(id) || t('project_chat.someone', 'A member'));
    const summary = `${names[0]}${ids.length > 1 ? ` +${ids.length - 1}` : ''}`;
    const extra = ids.length - max;
    return (
        <span className="inline-flex items-center gap-1.5 max-w-full min-w-0" data-testid="task-assignees" title={names.join(', ')}>
            <span className="flex shrink-0 -space-x-1.5">
                {ids.slice(0, max).map(id => <Avatar key={id} name={people.nameOf(id)} size="sm" picture={people.avatarOf(id)} color={people.colorOf(id)} className="!ring-[var(--bg-card)]" />)}
                {extra > 0 && (
                    <span className="relative inline-grid place-items-center w-6 h-6 rounded-full bg-[var(--bg-secondary)] text-[10px] font-semibold text-[var(--text-secondary)] tabular-nums ring-2 ring-[var(--bg-card)]" aria-hidden="true">+{extra}</span>
                )}
            </span>
            {showName
                ? <span className="text-[12px] text-[var(--text-secondary)] min-w-0 wrap-anywhere">{summary}</span>
                : <span className="sr-only">{summary}</span>}
        </span>
    );
}

/**
 * The quiet facts of a task as one meta line: checklist, links, points, due date and the
 * priority glyph. Text only, 11.5px tertiary; colour appears only when a date is at risk.
 */
export function TaskMeta({ task, showPoints = true, showPriority = true }: { task: ProjectTask; showPoints?: boolean; showPriority?: boolean }) {
    const { t, locale } = useTranslation();
    const progress = checklistProgress(task.checklist);
    const advanced = useAdvancedPlanning();
    const points = showPoints && advanced ? storyPoints(task) : null;
    const due = dueState(task.dueDate, task.status);
    return (
        <>
            {progress && (
                <span className={`inline-flex items-center gap-1 ${progress.done === progress.total ? 'text-[var(--success-ink)]' : ''}`} title={t('project_tasks.checklist_progress', '{done} of {total} steps done', progress)}>
                    <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />{progress.done}/{progress.total}
                </span>
            )}
            {task.links.length > 0 && (
                <span className="inline-flex items-center gap-1" title={t('project_tasks.links_count', '{count} linked', { count: task.links.length })}>
                    <Link2 className="w-3.5 h-3.5" aria-hidden="true" />{task.links.length}
                </span>
            )}
            {!!points && <span className="whitespace-nowrap">{t('project_tasks.points_short', '{points} pts', { points })}</span>}
            {task.dueDate && (
                <span title={t('project_tasks.due_label', 'Due date')}
                    className={`inline-flex items-center gap-1 whitespace-nowrap ${due === 'overdue' ? 'text-[var(--error-ink)] font-medium' : due === 'soon' ? 'text-[var(--warning-ink)]' : ''}`}>
                    <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" />{formatDue(task.dueDate, locale)}
                </span>
            )}
            {task.source?.kind === 'meeting' && (
                <span className="inline-flex" title={t('project_work.tasks.from_meeting_mark', 'From a meeting')} data-testid="task-from-meeting">
                    <Mic className="w-3.5 h-3.5" aria-hidden="true" /><span className="sr-only">{t('project_work.tasks.from_meeting_mark', 'From a meeting')}</span>
                </span>
            )}
            {showPriority && <PriorityIcon priority={task.priority} />}
        </>
    );
}
