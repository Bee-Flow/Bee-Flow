// The items inside a work item (advanced planning: an epic's stories, a
// story's tasks), as rows of the task drawer. What a task links to is
// TaskLinks.tsx.

import type { ProjectTask, TaskLink } from '@/api/queries/projectTasks';
import { useTranslation } from '@/hooks/useTranslation';
import { TypeIcon } from './TaskFields';
import { workItemType } from './taskPlanning';
import { statusLabel } from './taskText';
import { SectionHeader } from './taskDialogParts';

export const ROW = 'group flex items-center gap-2 min-h-9 px-2 py-1.5 -mx-2 rounded-lg hover:bg-[var(--item-hover-bg)] transition-colors';
const ROW_TITLE = 'flex-1 min-w-0 flex items-center gap-2 text-left text-[13px] text-[var(--text-primary)] disabled:cursor-default';

export function TaskTitle({ item, onOpen }: { item: ProjectTask; onOpen?: (link: TaskLink) => void }) {
    const { t } = useTranslation();
    return (
        <button type="button" onClick={() => onOpen?.({ kind: 'task', id: item.id })} disabled={!onOpen} className={ROW_TITLE}>
            <TypeIcon type={workItemType(item)} />
            <span className={`min-w-0 wrap-anywhere ${item.status === 'done' ? 'line-through text-[var(--text-tertiary)]' : ''}`}>{item.title || t('project_tasks.untitled', 'Untitled task')}</span>
        </button>
    );
}

/** The items whose parent this one is. Shown only when there are any. */
export function SubItems({ task, tasks, onOpen }: { task: ProjectTask | null | undefined; tasks: ProjectTask[]; onOpen?: (link: TaskLink) => void }) {
    const { t } = useTranslation();
    const children = task ? tasks.filter(item => item.parentTaskId === task.id) : [];
    if (!children.length) return null;
    const done = children.filter(child => child.status === 'done').length;
    return (
        <section>
            <SectionHeader title={t('project_tasks.sub_items', 'Sub-items')} count={`${done}/${children.length}`} />
            <ul className="list-none m-0 p-0">
                {children.map(child => (
                    <li key={child.id} className={ROW}>
                        <TaskTitle item={child} onOpen={onOpen} />
                        <span className="flex-none text-[11.5px] text-[var(--text-tertiary)]">{statusLabel(t, child.status)}</span>
                    </li>
                ))}
            </ul>
        </section>
    );
}
