import type { AppDefinition } from '../inspector/appDefinition';

/**
 * The editor's ops on the server triggers of schema 3 (definition.triggers; the server's rules
 * are server/appStudio/triggers/). Pure, like the rest of state/: each returns a new definition,
 * or the same one when nothing changed. An empty list REMOVES the key, so an app that ends up
 * without triggers is stored exactly like one that never had any.
 */

export type TriggerSchedule = { cron: string; tz: string } | { everyMinutes: number };
export interface ServerTrigger { id: string; kind: string; actionId: string; schedule?: TriggerSchedule; enabled?: false; [key: string]: unknown }

/** Triggers in one app (MAX_TRIGGERS in server/appStudio/triggers/triggerSpec.mts). */
export const MAX_SERVER_TRIGGERS = 20;
/** The longest interval: one year in minutes. */
export const MAX_EVERY_MINUTES = 525_600;

/** The app's triggers as stored (a malformed list reads as none). */
export function definitionTriggers(def: AppDefinition | null | undefined): ServerTrigger[] {
    return Array.isArray(def?.triggers) ? (def.triggers as ServerTrigger[]).filter((t) => t && typeof t === 'object') : [];
}

/** The app's triggers, as a whole list; [] removes the key. */
export function setTriggers(def: AppDefinition, triggers: ServerTrigger[]): AppDefinition {
    const { triggers: _old, ...rest } = def;
    if (!triggers.length) return def.triggers === undefined ? def : rest;
    return { ...rest, triggers };
}

/** A new schedule trigger for `actionId`: every hour, with the first free `trigger<n>` id. */
export function newScheduleTrigger(taken: ServerTrigger[], actionId: string): ServerTrigger {
    return { id: freeTriggerId(taken), kind: 'schedule', actionId, schedule: { everyMinutes: 60 } };
}

/** The first free `trigger<n>` id. */
function freeTriggerId(taken: ServerTrigger[]): string {
    const ids = new Set(taken.map((t) => t.id));
    let n = 1;
    while (ids.has(`trigger${n}`)) n++;
    return `trigger${n}`;
}

/** A new webhook trigger for `actionId`. Its address and secret are the server's, made at a publish: never in the definition. */
export function newWebhookTrigger(taken: ServerTrigger[], actionId: string): ServerTrigger {
    return { id: freeTriggerId(taken), kind: 'webhook', actionId, auth: 'hmac' };
}

/**
 * A new threshold trigger for `actionId` on the measure, the comparison and the limit the author gave,
 * checked every hour unless a schedule is given. Only made once all three are known: the server drops a
 * threshold trigger without them (server/appStudio/triggers/kinds/measureThreshold.mts), so there is no
 * made-up limit to fall back on.
 */
export function newThresholdTrigger(taken: ServerTrigger[], actionId: string, threshold: { measure: string; op: string; value: number; schedule?: TriggerSchedule }): ServerTrigger {
    const { measure, op, value, schedule = { everyMinutes: 60 } } = threshold;
    return { id: freeTriggerId(taken), kind: 'measureThreshold', actionId, measure, op, value, schedule };
}

export const isThresholdTrigger = (t: ServerTrigger): boolean => t.kind === 'measureThreshold';

export const isWebhookTrigger = (t: ServerTrigger): boolean => t.kind === 'webhook';

/** A trigger that starts when a source has loaded new data into a table (made by the builder or by hand in the definition; it has no fields to edit here). */
export const isDataReadyTrigger = (t: ServerTrigger): boolean => t.kind === 'dataReady';

/** `enabled` is only stored as false. */
export function withEnabled(trigger: ServerTrigger, enabled: boolean): ServerTrigger {
    const { enabled: _old, ...rest } = trigger;
    return enabled ? rest : { ...rest, enabled: false };
}

export const isInterval = (s: TriggerSchedule | undefined): s is { everyMinutes: number } => !!s && 'everyMinutes' in s;

/** A whole number of minutes from 1 to a year, from what was typed. */
export function clampMinutes(raw: string): number {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(n, MAX_EVERY_MINUTES);
}
