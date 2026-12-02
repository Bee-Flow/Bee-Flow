import { useCallback, useState } from 'react';
import scopedStorage from '@/utils/scopedStorage';

/**
 * An on/off choice the person keeps: stored per user in this browser, so a new
 * chat and a new visit start with what they last chose.
 */
export function useStoredSwitch(storageKey: string, fallback = false): [boolean, (on: boolean) => void] {
    const [on, setOn] = useState(() => {
        const stored = scopedStorage.getItem(storageKey);
        return stored === null ? fallback : stored === 'true';
    });
    const change = useCallback((next: boolean) => {
        setOn(next);
        scopedStorage.setItem(storageKey, String(next));
    }, [storageKey]);
    return [on, change];
}
