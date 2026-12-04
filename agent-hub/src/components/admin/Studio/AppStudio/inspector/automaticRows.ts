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

/** "When a row is added to Requests": a record trigger names its table and the changes it listens to. */
function recordHeading(trigger: object, t: TranslateFn, tableName: (id?: string | null) => string | null): string {
    const { tableId, on: events } = trigger as { tableId?: unknown; on?: unknown };
    const id = typeof tableId === 'string' ? tableId : null;
    const table = (id && tableName(id)) || t(`${NS}.auto_table_fallback`, 'a table');
    const on = Array.isArray(events) ? events : [];
    if (on.length === 1 && on[0] === 'create') return t(`${NS}.auto_record_create`, 'When a row is added to {table}', { table });
    if (on.length === 1 && on[0] === 'update') return t(`${NS}.auto_record_update`, 'When a row in {table} is changed', { table });
    if (on.length === 1 && on[0] === 'delete') return t(`${NS}.auto_record_delete`, 'When a row is deleted from {table}', { table });
    return t(`${NS}.auto_record`, 'When a row in {table} changes', { table });
}

/** What one screen runs by itself: its `onOpen` slot and its timers. */
function screenRows(screen: NonNullable<AppDefinition['screens']>[number], t: TranslateFn): AutomaticRow[] {
    const rows: AutomaticRow[] = [];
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
    return rows;
}

/**
 * Everything the app does without anyone clicking, read from the definition alone: what runs when a
 * screen opens, its timers, the watchers and the server triggers. Whether a trigger is armed or paused
 * needs the server, so that stays in the Logic view.
 */
export function automaticRows(
    definition: AppDefinition | null | undefined,
    t: TranslateFn,
    tableName: (id?: string | null) => string | null = () => null,
): AutomaticRow[] {
    const rows: AutomaticRow[] = [];
    for (const screen of definition?.screens || []) rows.push(...screenRows(screen, t));
    for (const watcher of definitionWatchers(definition)) {
        rows.push({ id: `watch:${watcher.id}`, heading: t(`${NS}.auto_watcher`, 'When a watched value changes'), actionIds: watcher.actionId });
    }
    for (const trigger of definitionTriggers(definition)) {
        const every = isInterval(trigger.schedule) ? trigger.schedule.everyMinutes : 0;
        let heading = trigger.kind === 'record' ? recordHeading(trigger, t, tableName) : triggerWhen(t, trigger.kind);
        if (every === 1) heading = t(`${NS}.auto_every_minute`, 'Every minute');
        else if (every > 1) heading = t(`${NS}.auto_every_minutes`, 'Every {count} minutes', { count: every });
        rows.push({ id: `trigger:${trigger.id}`, heading, actionIds: trigger.actionId });
    }
    return rows;
}
