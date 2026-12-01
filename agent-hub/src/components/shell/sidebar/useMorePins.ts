import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { readMenuPins, saveMenuPins } from '@/api/menuPins';
import { PINNABLE_IDS, type PinnableId } from '@/authedApp/morePlaces';
import scopedStorage from '@/utils/scopedStorage';

/** This browser's copy, for the first paint. */
const MIRROR = 'sidebar_more_pins';
const KEY = ['user-settings', 'menu-pins'] as const;

/** A stored value as known places, each once, in the order they were kept. */
export function menuPinsOf(value: unknown): PinnableId[] {
    if (!Array.isArray(value)) return [];
    return [...new Set(value)].filter((id): id is PinnableId => PINNABLE_IDS.some((known) => known === id));
}

function readMirror(): PinnableId[] {
    try { return menuPinsOf(JSON.parse(scopedStorage.getItem(MIRROR) ?? '[]')); } catch { return []; }
}

const NONE: PinnableId[] = [];
const writeMirror = (pins: readonly PinnableId[]) => scopedStorage.setItem(MIRROR, JSON.stringify(pins));

/**
 * The places of More this person keeps in their menu. Theirs on every device: the server holds the list, this
 * browser a copy for the first paint. A server that cannot answer leaves the copy as it is.
 */
export function useMorePins(): { pins: PinnableId[]; toggle: (id: PinnableId) => void } {
    const qc = useQueryClient();
    // One copy for every reader: the menu and the overview page change together.
    const { data } = useQuery<PinnableId[]>({
        queryKey: KEY,
        placeholderData: readMirror,
        staleTime: Infinity,
        retry: false,
        queryFn: async () => {
            const stored = await readMenuPins();
            if (stored === null) return readMirror();
            const pins = menuPinsOf(stored);
            writeMirror(pins);
            return pins;
        },
    });
    const toggle = useCallback((id: PinnableId) => {
        // A read still on its way would put the old list back.
        void qc.cancelQueries({ queryKey: KEY });
        const now = qc.getQueryData<PinnableId[]>(KEY) ?? readMirror();
        const next = now.includes(id) ? now.filter((p) => p !== id) : [...now, id];
        writeMirror(next);
        qc.setQueryData(KEY, next);
        void saveMenuPins(next);
    }, [qc]);
    return { pins: data ?? NONE, toggle };
}
