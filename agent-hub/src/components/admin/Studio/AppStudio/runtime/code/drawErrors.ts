import { useSyncExternalStore } from 'react';

/**
 * Which code components of an app failed to draw in this browser tab, with the message their frame
 * reported (CodeComponentHost.tsx). The code panel reads it: a green build whose component throws
 * while drawing says so there, not only on the canvas. Kept per app and component name; a component
 * that draws again (new code, new values) clears its line.
 */

type Errors = Readonly<Record<string, string>>;

const byApp = new Map<string, Errors>();
const listeners = new Set<() => void>();
const NONE: Errors = Object.freeze({});

function emit(): void {
    for (const listener of listeners) listener();
}

/** Record (or with null, clear) that `name` of `appId` could not be drawn. */
export function reportDrawError(appId: string, name: string, message: string | null): void {
    const current = byApp.get(appId) ?? NONE;
    if (message === null) {
        if (!Object.hasOwn(current, name)) return;
        const { [name]: _gone, ...rest } = current;
        byApp.set(appId, rest);
    } else {
        if (current[name] === message) return;
        byApp.set(appId, { ...current, [name]: message });
    }
    emit();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/** The components of `appId` that could not be drawn, by name, with their message. */
export function useDrawErrors(appId: string): Errors {
    return useSyncExternalStore(subscribe, () => byApp.get(appId) ?? NONE, () => NONE);
}
