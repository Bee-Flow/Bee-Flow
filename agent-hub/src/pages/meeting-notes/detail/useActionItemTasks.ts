import { useMemo } from 'react';
import { useMeetingTaskSuggestions, useProjectTasksQuery, useUpdateTask, type ProjectTask } from '@/api/queries/projectTasks';
import { actionItemKey } from './actionItemKey';
import type { MeetingActionItem } from './meetingDetailTypes';

const NONE: ReadonlyMap<string, string> = new Map();

/**
 * Which action items of a meeting already became a task in its project
 * (action item id → task id), so each can say "In tasks" with a link. Read
 * from the project's task suggestions, which the server derives from the tasks
 * a batch made; a meeting in no project has none, and a reader who may not see
 * the project's tasks simply gets none (the request is refused, not shown).
 * Re-read after "Add to tasks", because creating tasks invalidates the
 * project's task queries.
 */
export default function useActionItemTasks(projectId: string | null, meetingId: string | null): ReadonlyMap<string, string> {
    const query = useMeetingTaskSuggestions(projectId || '', projectId ? meetingId : null);
    const suggestions = query.data?.suggestions;
    return useMemo(() => {
        if (!suggestions?.length) return NONE;
        const out = new Map<string, string>();
        for (const s of suggestions) if (s.itemId && s.createdTaskId) out.set(s.itemId, s.createdTaskId);
        return out;
    }, [suggestions]);
}

/** What an action item that became a task follows: the task, and whether it is done. */
export interface FollowedTask { taskId: string; done: boolean }

/** For each action item that became a task: that task's state now (null until the project's tasks are known). */
export function followedTasks(links: ReadonlyMap<string, string>, tasks: readonly ProjectTask[] | undefined): ReadonlyMap<string, FollowedTask> {
    const out = new Map<string, FollowedTask>();
    if (!tasks) return out;
    for (const [itemId, taskId] of links) {
        const task = tasks.find(candidate => candidate.id === taskId);
        if (task) out.set(itemId, { taskId, done: task.status === 'done' });
    }
    return out;
}

/** The meeting as its page shows it: an item that is a task is ticked exactly when the task is done. */
export function withTaskStatus<M extends { actionItems?: MeetingActionItem[] }>(meeting: M, followed: ReadonlyMap<string, FollowedTask>): M {
    if (!followed.size || !meeting.actionItems?.length) return meeting;
    return {
        ...meeting,
        actionItems: meeting.actionItems.map((item) => {
            const task = item.id ? followed.get(item.id) : undefined;
            return task && !!item.done !== task.done ? { ...item, done: task.done } : item;
        }),
    };
}

/**
 * An action item that is "In tasks" follows its task: completing the task
 * (on the board, in the drawer, here) ticks the item, and ticking the item
 * here completes the task. The task is the one place the state lives; an item
 * that is not a task keeps its own tick in the meeting.
 */
export function useActionItemsFollowTasks<M extends { actionItems?: MeetingActionItem[] }>(projectId: string | null, meeting: M | null | undefined, links: ReadonlyMap<string, string>) {
    const tasks = useProjectTasksQuery(links.size ? projectId : null).data?.tasks;
    const update = useUpdateTask(projectId || '');
    const followed = useMemo(() => followedTasks(links, tasks), [links, tasks]);
    const shown = useMemo(() => (meeting ? withTaskStatus(meeting, followed) : meeting), [meeting, followed]);
    /** Ticks or unticks the task behind an item. False: the item is not a task, so its own tick is the meeting's. */
    const toggleTask = (itemKey: string | undefined): boolean => {
        const items = meeting?.actionItems || [];
        const item = items.find((candidate, index) => actionItemKey(candidate, index) === itemKey);
        const task = item?.id ? followed.get(item.id) : undefined;
        if (!task) return false;
        update.mutate({ id: task.taskId, patch: { status: task.done ? 'todo' : 'done' } });
        return true;
    };
    return { meeting: shown, toggleTask, failed: update.isError };
}
