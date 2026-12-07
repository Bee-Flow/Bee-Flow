/**
 * The person's own edits of a live surface (./localModel.ts), kept outside the card: a surface moves to the latest
 * answer that changed it (./conversation.ts), and the card under the new answer is a new component. Keyed by the
 * answer that created the surface and the surface id, so edits stay with that surface for the life of the page.
 */
import { useCallback, useState } from 'react';
import type { LocalEdit } from './localModel';

/** Surfaces remembered at most; the oldest go first. */
const MAX_SURFACES = 200;

const store = new Map<string, LocalEdit[]>();

export function editsKeyOf(creatorId: string, surfaceId: string): string {
    return `${creatorId}\u0000${surfaceId}`;
}

function remember(key: string, edits: LocalEdit[]) {
    store.delete(key);
    store.set(key, edits);
    while (store.size > MAX_SURFACES) {
        const oldest = store.keys().next().value;
        if (oldest === undefined) break;
        store.delete(oldest);
    }
}

/** The edits of one surface and a writer; without a key (a read-only version) they live only in this component. */
export function useSurfaceEdits(key: string | null): [LocalEdit[], (change: (prev: LocalEdit[]) => LocalEdit[]) => void] {
    const [edits, setEdits] = useState<LocalEdit[]>(() => (key ? store.get(key) ?? [] : []));
    const update = useCallback((change: (prev: LocalEdit[]) => LocalEdit[]) => {
        setEdits(prev => {
            const next = change(prev);
            if (key) remember(key, next);
            return next;
        });
    }, [key]);
    return [edits, update];
}

/** Forget every surface's edits (tests start from a clean page). */
export function forgetA2uiEdits(): void {
    store.clear();
}
