// A short list kept in the tab's session storage and shared with every component that reads it: the
// proposals the assistant made in the builder chat (a column, a model), so a reload of the page keeps
// a card until it is used or dismissed. Without storage (a private window that refuses it) the list
// lives until the page reloads.
import { logger } from '@/utils/logger';

export interface SessionList<T> {
    get(): T[];
    set(next: T[]): void;
    subscribe(listener: () => void): () => void;
}

export function sessionList<T>(storeKey: string, parse: (v: unknown) => T | null, max: number): SessionList<T> {
    const listeners = new Set<() => void>();
    const load = (): T[] => {
        try {
            const raw: unknown = JSON.parse(sessionStorage.getItem(storeKey) || '[]');
            return Array.isArray(raw) ? raw.map(parse).filter((p): p is T => p !== null).slice(-max) : [];
        } catch {
            return [];
        }
    };
    let items: T[] = load();
    return {
        get: () => items,
        set: (next) => {
            items = next.slice(-max);
            try {
                if (items.length) sessionStorage.setItem(storeKey, JSON.stringify(items));
                else sessionStorage.removeItem(storeKey);
            } catch (err) {
                logger.debug('proposals not kept', err);
            }
            for (const l of listeners) l();
        },
        subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    };
}

/** The answer of a tool call (its `result` is the tool's answer as JSON text) when it is `name`'s and went well, else null. */
export function toolAnswer(data: { name?: unknown; ok?: unknown; result?: unknown }, name: string): Record<string, unknown> | null {
    if (data.name !== name || data.ok === false || typeof data.result !== 'string') return null;
    try {
        const answer: unknown = JSON.parse(data.result);
        return answer && typeof answer === 'object' && !Array.isArray(answer) ? answer as Record<string, unknown> : null;
    } catch {
        return null;
    }
}
