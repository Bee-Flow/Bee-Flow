import type { TranslateFn } from '@/hooks/useTranslation';
import { triggerWhen } from '../editor/logicRows.helpers';
import { definitionWatchers, screenTimers } from '../state/triggerOps';
import { definitionTriggers, isInterval } from '../state/serverTriggerOps';
import type { AppDefinition } from './appDefinition';

const NS = 'studio_apps_effects';

/** One thing that runs by itself: when it runs, and the slot of actions it runs. */
export interface AutomaticRow {
    /** A stable React key. */
    id: string;
    heading: string;
    actionIds: unknown;
}

/**
 * Everything the app does without anyone clicking, read from the definition alone: what runs when a
 * screen opens, its timers, the watchers and the server triggers. Whether a trigger is armed or paused
 * needs the server, so that stays in the Logic view.
 */
export function automaticRows(definition: AppDefinition | null | undefined, t: TranslateFn): AutomaticRow[] {
    const rows: AutomaticRow[] = [];
    for (const screen of definition?.screens || []) {
        const screenName = screen.name || t('app_studio.screens.untitled', 'Screen');
        const open = (screen.events as { onOpen?: unknown } | undefined)?.onOpen;
        if (open) {
            rows.push({ id: `open:${screen.id}`, heading: t(`${NS}.auto_on_open`, 'When the “{screen}” screen opens', { screen: screenName }), actionIds: open });
        }
        for (const timer of screenTimers(screen)) {
            const seconds = Number(timer.everySeconds);
            const heading = seconds === 1
                ? t(`${NS}.auto_timer_one`, 'Every second while the “{screen}” screen is open', { screen: screenName })
                : t(`${NS}.auto_timer`, 'Every {count} seconds while the “{screen}” screen is open', { count: seconds, screen: screenName });
            rows.push({ id: `timer:${screen.id}:${timer.id}`, heading, actionIds: timer.actionId });
        }
    }
    for (const watcher of definitionWatchers(definition)) {
        rows.push({ id: `watch:${watcher.id}`, heading: t(`${NS}.auto_watcher`, 'When a watched value changes'), actionIds: watcher.actionId });
    }
    for (const trigger of definitionTriggers(definition)) {
        const every = isInterval(trigger.schedule) ? trigger.schedule.everyMinutes : 0;
        let heading = triggerWhen(t, trigger.kind);
        if (every === 1) heading = t(`${NS}.auto_every_minute`, 'Every minute');
        else if (every > 1) heading = t(`${NS}.auto_every_minutes`, 'Every {count} minutes', { count: every });
        rows.push({ id: `trigger:${trigger.id}`, heading, actionIds: trigger.actionId });
    }
    return rows;
}
