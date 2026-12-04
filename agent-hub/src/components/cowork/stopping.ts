/**
 * What its owner pressed Stop on and is not over yet: the server ends a step first. The page of the assignment and its
 * row in the list share it, so both say Stopping until it has ended (./coworkTaskStatus.ts). Held per run of it: what is
 * started after that one is never shown as being stopped.
 */
import { useSyncExternalStore } from 'react';
import type { CoworkItem } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';
import { errorMessage, errorStatus } from '@/utils/caughtError';

type StopItem = Pick<CoworkItem, 'id' | 'runCount'>;

const marks = new Map<string, number>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());

export function markStopping({ id, runCount }: StopItem): void {
    marks.set(id, runCount);
    tell();
}

/** It is over, or it could not be stopped. */
export function clearStopping(id: string): void {
    if (marks.delete(id)) tell();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function useStopping({ id, runCount }: StopItem): boolean {
    return useSyncExternalStore(subscribe, () => marks.has(id) && marks.get(id) === runCount, () => false);
}

/** Why a Stop did not stop it: the server's own sentence for a refusal (4xx), else the reader's words for a failure. */
export function stopRefusal(error: unknown, t: TranslateFn): string {
    const status = errorStatus(error) ?? 0;
    const own = status >= 400 && status < 500 ? errorMessage(error) : '';
    return own || t('cowork_home_flow.stop_failed', 'Bee could not stop it. Try again.');
}
