/** A task's one status word, from the task, what of it waits in "Needs you" and how its last run ended (shared with every row: one query each). */

import { useCoworkHome } from './home';
import { useNeedsYou } from './queries';
import { statusCardOf, taskStatus, type TaskStatus, type TaskWork } from '../model/taskStatus';
import type { CoworkSchedule } from '../model/types';

export function useTaskStatus(schedule: CoworkSchedule | null | undefined, work: TaskWork | null = null): TaskStatus | null {
    const needs = useNeedsYou();
    const outcomes = useCoworkHome().data?.outcomes;
    if (!schedule) return null;
    const cards = (needs.data ?? []).filter((n) => n.itemId === schedule.id).map(statusCardOf);
    return taskStatus(schedule, cards, work, outcomes?.[schedule.id] ?? null);
}
