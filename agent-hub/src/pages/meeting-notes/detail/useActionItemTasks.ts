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

/** A title as people retype it: case, spacing and a closing full stop do not make it another task. */
export function sameTaskText(text: string | undefined): string {
    return (text || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
}

/**
 * Every action item of this meeting that is a task in its project (item id → task id): the items the
 * suggestions name, the tasks that say they came from an item of this meeting, and an item whose text
 * is the title of a task made by hand (one that came from no other meeting), each task taken once. A
 * task made by hand from an item is the same piece of work, so the meeting shows its state too.
 */
export function linkedTasks(links: ReadonlyMap<string, string>, tasks: readonly ProjectTask[] | undefined,
    meetingId: string | null | undefined, items: readonly MeetingActionItem[] | undefined): ReadonlyMap<string, string> {
    if (!tasks?.length) return links;
    const out = new Map(links);
    const taken = new Set(out.values());
    const link = (itemId: string, taskId: string) => { out.set(itemId, taskId); taken.add(taskId); };
    for (const task of tasks) {
        const itemId = fromThisMeeting(task, meetingId);
        if (itemId && !out.has(itemId) && !taken.has(task.id)) link(itemId, task.id);
    }
    for (const item of items || []) {
        const text = sameTaskText(item.text);
        if (!item.id || !text || out.has(item.id)) continue;
        const task = tasks.find(candidate => !taken.has(candidate.id) && madeHereOrByHand(candidate, meetingId) && sameTaskText(candidate.title) === text);
        if (task) link(item.id, task.id);
    }
    return out.size === links.size ? links : out;
}

/** The item of this meeting a task says it came from, if any. */
function fromThisMeeting(task: ProjectTask, meetingId: string | null | undefined): string | null {
    const from = task.source;
    return from?.kind === 'meeting' && from.id === meetingId && from.itemId ? from.itemId : null;
}

/** A task made by hand, or from this meeting: never one another meeting made. */
function madeHereOrByHand(task: ProjectTask, meetingId: string | null | undefined): boolean {
    return !task.source || task.source.id === meetingId;
}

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
 * An action item that is "In tasks" (or whose task was made by hand with its words) follows its task: completing the task
 * (on the board, in the drawer, here) ticks the item, and ticking the item
 * here completes the task. The task is the one place the state lives; an item
 * that is not a task keeps its own tick in the meeting.
 */
export function useActionItemsFollowTasks<M extends { id?: string; actionItems?: MeetingActionItem[] }>(projectId: string | null, meeting: M | null | undefined, suggested: ReadonlyMap<string, string>) {
    const tasks = useProjectTasksQuery(projectId).data?.tasks;
    const update = useUpdateTask(projectId || '');
    const links = useMemo(() => linkedTasks(suggested, tasks, meeting?.id, meeting?.actionItems), [suggested, tasks, meeting?.id, meeting?.actionItems]);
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
    return { meeting: shown, links, toggleTask, failed: update.isError };
}
