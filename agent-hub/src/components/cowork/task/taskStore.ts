/**
 * What its owner was doing with an assignment, kept for the visit (sessionStorage, per account): the sentence being
 * typed to Bee, the conversation, what Bee was told and is not saved yet, and the rows of Settings that were edited.
 * So leaving the page, a reload or Back loses nothing. Gone with the browser tab or at sign-out; storage that is off keeps nothing.
 */
import { useSyncExternalStore } from 'react';
import { getCurrentUser, scopedKey } from '@/utils/scopedStorage';

const PREFIX = 'cowork-task';
const listeners = new Set<() => void>();

// The account's own prefix: signing out sweeps it (scopedStorage.clearUser).
const keyOf = (id: string, part: string) => scopedKey(getCurrentUser() ?? '', `${PREFIX}:${id}:${part}`);

export function readKept<T>(id: string, part: string): T | null {
    try {
        const text = sessionStorage.getItem(keyOf(id, part));
        return text ? JSON.parse(text) as T : null;
    } catch {
        return null;
    }
}

/** Keep a value; null forgets it. */
export function keep(id: string, part: string, value: unknown): void {
    try {
        if (value === null) sessionStorage.removeItem(keyOf(id, part));
        else sessionStorage.setItem(keyOf(id, part), JSON.stringify(value));
    } catch {
        return;
    }
    listeners.forEach((listener) => listener());
}

/** The assignment is gone (deleted, given away): nothing of it stays behind. */
export function forgetTask(id: string): void {
    const mine = keyOf(id, '');
    try {
        for (const key of Object.keys(sessionStorage)) if (key.startsWith(mine)) sessionStorage.removeItem(key);
    } catch {
        return;
    }
    listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

/** Whether something is kept under these parts, as it changes (the dot on a tab with unsaved edits). */
export function useIsKept(id: string, parts: readonly string[]): boolean {
    const look = () => parts.some((part) => readKept(id, part) !== null);
    return useSyncExternalStore(subscribe, look, () => false);
}
