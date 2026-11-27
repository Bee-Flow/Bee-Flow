import { useMemo } from 'react';
import { useMeetingTaskSuggestions } from '@/api/queries/projectTasks';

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
