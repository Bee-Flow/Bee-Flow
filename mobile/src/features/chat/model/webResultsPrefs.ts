/**
 * Whether the web results card under an answer is folded: one choice per person on this phone, as the web keeps
 * `chat.webResults.collapsed`. A zustand store persisted to AsyncStorage, so every card on screen reads one value
 * and folding one folds the next. A failed write only costs the choice after a restart.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useStore } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createStore } from 'zustand/vanilla';

interface WebResultsPrefs {
    collapsed: boolean;
    setCollapsed: (collapsed: boolean) => void;
}

export const webResultsPrefs = createStore<WebResultsPrefs>()(
    persist(
        (set) => ({ collapsed: false, setCollapsed: (collapsed) => set({ collapsed }) }),
        {
            name: 'beeflow.chat.webResults.v1',
            storage: createJSONStorage(() => AsyncStorage),
            partialize: (s) => ({ collapsed: s.collapsed }),
        },
    ),
);

export function useWebResultsCollapsed(): [boolean, (collapsed: boolean) => void] {
    const collapsed = useStore(webResultsPrefs, (s) => s.collapsed);
    const setCollapsed = useStore(webResultsPrefs, (s) => s.setCollapsed);
    return [collapsed, setCollapsed];
}
