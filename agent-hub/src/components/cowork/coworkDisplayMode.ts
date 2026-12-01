import { createContext, useContext } from 'react';

/** Talking with Bee (the orb), or the plain overview. */
export type CoworkMode = 'orb' | 'advanced';
export const DisplayMode = createContext<CoworkMode>('orb');
export const useCoworkMode = () => useContext(DisplayMode);

const visitModes = new Map<string, CoworkMode>();
export function rememberMode(key: string, value: CoworkMode) {
    try { localStorage.setItem(key, value); }
    catch { visitModes.set(key, value); }
}

export function savedMode(key: string): CoworkMode | null {
    const fallback = visitModes.get(key);
    if (fallback) return fallback;
    try {
        const value = localStorage.getItem(key);
        // "Chat only" is no view any more: whoever chose it talks to Bee.
        if (value === 'chat') return 'orb';
        return value === 'orb' || value === 'advanced' ? value : null;
    } catch { return null; }
}
