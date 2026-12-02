// The tasks whose delete still waits for its Undo to run out. They are gone for the reader at once, in every list
// and count, also when a tab is left and opened again or a refetch brings them back from the server meanwhile.

import { useSyncExternalStore } from 'react';

let waiting: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

const read = () => waiting;
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export function markTaskDeleting(id: string, gone: boolean): void {
    const next = new Set(waiting);
    if (gone) next.add(id); else next.delete(id);
    waiting = next;
    listeners.forEach(listener => listener());
}

export function usePendingTaskDeletes(): ReadonlySet<string> {
    return useSyncExternalStore(subscribe, read);
}

export function withoutDeleting<T extends { id: string }>(tasks: T[], pending: ReadonlySet<string>): T[] {
    return pending.size ? tasks.filter(task => !pending.has(task.id)) : tasks;
}
