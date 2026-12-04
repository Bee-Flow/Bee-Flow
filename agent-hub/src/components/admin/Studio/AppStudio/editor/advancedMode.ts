import { useSyncExternalStore } from 'react';
import { getCurrentUser, getItem, setItem } from '@/utils/scopedStorage';

/**
 * "Advanced mode" of App Studio: off, an app's logic is one sentence per place and the agent edits
 * it; on, the step-by-step editors show too. One switch for the whole editor, remembered per user.
 *
 * A leaf module on purpose (it imports nothing of the editor): the header, the inspector and the
 * chat all read it, and an import between those would close a loop.
 *
 * Every mounted reader updates together, so the toggle in the header and an inspector panel never
 * disagree. Without a signed-in user nothing can be stored, so the choice lives in memory for the
 * page's lifetime.
 */

const KEY = 'appStudioAdvanced';

let memory = false;
const listeners = new Set<() => void>();

const notify = (): void => { for (const listener of [...listeners]) listener(); };

/** The user's choice; off until they turn it on. */
export function getAdvancedMode(): boolean {
    return getCurrentUser() ? getItem(KEY) === '1' : memory;
}

export function setAdvancedMode(on: boolean): void {
    if (getCurrentUser()) setItem(KEY, on ? '1' : '0');
    else memory = on;
    notify();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    // Another tab of the same user turned it on or off.
    window.addEventListener('storage', listener);
    return () => {
        listeners.delete(listener);
        window.removeEventListener('storage', listener);
    };
}

export function useAdvancedMode(): [boolean, (on: boolean) => void] {
    const on = useSyncExternalStore(subscribe, getAdvancedMode, () => false);
    return [on, setAdvancedMode];
}
