// Whether the steps of an answer show their technical details (the raw input and result) when a step is opened.
// Off for everyone until they ask for it once; whoever asked keeps it on in this browser: someone who reads the
// payload wants it every time, and everyone else never sees it (Tom, 2026-11-30).
import { useSyncExternalStore } from 'react';
import { logger } from '@/utils/logger';

const KEY = 'beeflow.chat.stepDetails';
const listeners = new Set<() => void>();

function read(): boolean {
    try { return window.localStorage.getItem(KEY) === 'technical'; } catch { return false; }
}

let technical: boolean | null = null;
const current = () => (technical ??= read());

export function setTechnicalDetails(on: boolean): void {
    technical = on;
    // A private window keeps no memory: the choice then lasts for this visit.
    try { window.localStorage.setItem(KEY, on ? 'technical' : 'plain'); } catch (err) { logger.debug('step details: choice not remembered', err); }
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function useTechnicalDetails(): boolean {
    return useSyncExternalStore(subscribe, current, () => false);
}

/** For tests: forget the choice held in memory, so the next read is the stored one. */
export function resetTechnicalDetails(): void {
    technical = null;
}
