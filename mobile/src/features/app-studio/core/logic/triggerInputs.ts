/** Typed event sources for the shared read-only Logic view. */
import { isObject } from '@/features/app-studio/mirror/actionSteps';

import type { AppDefinition, AppScreen } from '../types';

function triggers(list: unknown) {
    return Array.isArray(list) ? list.filter(isObject).map((item) => ({
        id: typeof item.id === 'string' ? item.id : '',
        kind: typeof item.kind === 'string' ? item.kind : '',
        actionId: typeof item.actionId === 'string' ? item.actionId : '',
        everySeconds: typeof item.everySeconds === 'number' ? item.everySeconds : 0,
        enabled: item.enabled,
    })) : [];
}

export const screenTimers = (screen: AppScreen) => triggers(screen.timers);
export const definitionWatchers = (definition: AppDefinition | null) => triggers(definition?.watchers);
export const definitionTriggers = (definition: AppDefinition | null) => triggers(definition?.triggers);
