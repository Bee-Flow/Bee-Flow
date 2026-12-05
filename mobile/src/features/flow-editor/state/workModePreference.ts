/**
 * The assistant's work mode and its "Check with me for big changes", kept
 * per automation on this device — the web keeps the same pair per automation
 * in its scoped storage (useBuilderShellState useWorkModePrefs:
 * `automationWorkMode:<id|new>`, `automationLargePlan:<id|new>`). A new
 * automation uses the 'new' slot until it has an id.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export interface WorkModePrefs {
    workMode: string;
    alwaysPlanLarge: boolean;
}

const modeKey = (id: string | null) => `beeflow.flow.workMode.${id || 'new'}`;
const largeKey = (id: string | null) => `beeflow.flow.largePlan.${id || 'new'}`;

/**
 * The stored pair, read once per automation; a failed read keeps the
 * defaults. `isMode` vets a stored id (a mode that no longer exists is ignored).
 */
export function useWorkModePrefs(automationId: string | null, defaults: WorkModePrefs, isMode: (id: unknown) => boolean) {
    const [prefs, setPrefs] = useState<WorkModePrefs>(defaults);
    useEffect(() => {
        let live = true;
        void AsyncStorage.multiGet([modeKey(automationId), largeKey(automationId)])
            .then((pairs) => {
                if (!live) return;
                const mode = pairs[0]?.[1] ?? null;
                const large = pairs[1]?.[1] ?? null;
                setPrefs((p) => ({
                    workMode: isMode(mode) && mode ? mode : p.workMode,
                    alwaysPlanLarge: large === null ? p.alwaysPlanLarge : large !== 'false',
                }));
            })
            .catch(() => undefined);
        return () => {
            live = false;
        };
    }, [automationId, isMode]);
    const setWorkMode = (workMode: string) => {
        setPrefs((p) => ({ ...p, workMode }));
        void AsyncStorage.setItem(modeKey(automationId), workMode).catch(() => undefined);
    };
    const setAlwaysPlanLarge = (alwaysPlanLarge: boolean) => {
        setPrefs((p) => ({ ...p, alwaysPlanLarge }));
        void AsyncStorage.setItem(largeKey(automationId), String(alwaysPlanLarge)).catch(() => undefined);
    };
    return { ...prefs, setWorkMode, setAlwaysPlanLarge };
}
