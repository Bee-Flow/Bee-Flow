import { removeAction, setAction } from './definitionOps';
import { definitionTriggers, newScheduleTrigger, newThresholdTrigger, setTriggers, type ServerTrigger, type TriggerSchedule } from './serverTriggerOps';
import type { AppAction, AppDefinition } from '../inspector/appDefinition';

/**
 * A report mailed on a schedule, and a warning mailed when a measure crosses a limit, as the editor
 * makes them without the Logic tab. Nothing new underneath: an action that holds one `send_view` step
 * (server/appStudio/componentSpecs/steps/send_view.js) and the trigger that starts it, a `schedule`
 * at set times or a `measureThreshold` (serverTriggerOps.ts). The Logic tab shows both as they are.
 *
 * How often is said in plain words (every day, every week on a day, every month on a day, at a time)
 * and written as the cron the schedule trigger stores. Pure, like the rest of state/.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export type Every = 'day' | 'week' | 'month';
/** `weekday` as the cron counts it: 0 is Sunday, 1 Monday … 6 Saturday. `time` is HH:MM. */
export interface DeliveryPlan { every: Every; weekday: number; monthDay: number; time: string }
export const DEFAULT_PLAN: DeliveryPlan = { every: 'week', weekday: 1, monthDay: 1, time: '08:00' };
/** The last day of the month a monthly report may name: every month has it. */
export const LAST_MONTH_DAY = 28;

/** Who gets the mail, and the owner's mailbox connection it is sent from. */
export interface ReportMail { recipients: string[]; connectorId: string }

const isDigits = (s: string | undefined): s is string => !!s && s.length <= 2 && [...s].every((c) => c >= '0' && c <= '9');

function hourMinute(time: string): [number, number] {
    const [h, m] = time.split(':');
    const hour = isDigits(h) ? Math.min(Number(h), 23) : 8;
    const minute = isDigits(m) ? Math.min(Number(m), 59) : 0;
    return [hour, minute];
}

/** The cron of a plan. */
export function planToCron(plan: DeliveryPlan): string {
    const [hour, minute] = hourMinute(plan.time);
    if (plan.every === 'day') return `${minute} ${hour} * * *`;
    if (plan.every === 'month') return `${minute} ${hour} ${Math.min(Math.max(Math.round(plan.monthDay) || 1, 1), LAST_MONTH_DAY)} * *`;
    return `${minute} ${hour} * * ${Math.min(Math.max(Math.round(plan.weekday) || 0, 0), 6)}`;
}

/** The plan a cron says in plain words, or null for a cron the words cannot say (written by hand or by the builder). */
export function cronToPlan(cron: string): DeliveryPlan | null {
    const parts = cron.trim().split(' ').filter(Boolean);
    if (parts.length !== 5) return null;
    const [minute, hour, dom, month, dow] = parts;
    if (!isDigits(minute) || !isDigits(hour) || month !== '*') return null;
    const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
    if (dom === '*' && dow === '*') return { ...DEFAULT_PLAN, every: 'day', time };
    if (dom === '*' && isDigits(dow) && Number(dow) <= 6) return { ...DEFAULT_PLAN, every: 'week', weekday: Number(dow), time };
    if (isDigits(dom) && dow === '*' && Number(dom) >= 1 && Number(dom) <= LAST_MONTH_DAY) return { ...DEFAULT_PLAN, every: 'month', monthDay: Number(dom), time };
    return null;
}

/** The one send_view step of an action that holds nothing else, or null. */
function onlySendView(action: unknown): Obj | null {
    if (!isObj(action) || action.kind !== 'sequence' || !Array.isArray(action.steps) || action.steps.length !== 1) return null;
    const step: unknown = action.steps[0];
    return isObj(step) && step.kind === 'send_view' ? step : null;
}

export interface ScreenDelivery { actionId: string; triggerId: string; mail: ReportMail; cron: string; tz: string }

/** The mailing of `screenId` on a schedule the editor made (or one of the same shape), or null. */
export function screenDelivery(def: AppDefinition, screenId: string): ScreenDelivery | null {
    for (const trigger of definitionTriggers(def)) {
        const schedule = trigger.schedule;
        if (trigger.kind !== 'schedule' || !schedule || !('cron' in schedule)) continue;
        const step = onlySendView(def.actions?.[trigger.actionId]);
        if (!step || step.screenId !== screenId || step.content === 'threshold') continue;
        const recipients = Array.isArray(step.recipients) ? step.recipients.filter((r): r is string => typeof r === 'string') : [];
        return { actionId: trigger.actionId, triggerId: trigger.id, mail: { recipients, connectorId: String(step.connectorId ?? '') }, cron: schedule.cron, tz: schedule.tz };
    }
    return null;
}

const putAction = setAction as (def: AppDefinition, actionId: string | null, action: AppAction) => { def: AppDefinition; actionId: string | null };

/** A new action that mails, and its trigger made by `makeTrigger`. */
function withMailAction(def: AppDefinition, step: Obj, makeTrigger: (taken: ServerTrigger[], actionId: string) => ServerTrigger): AppDefinition {
    const { def: withAction, actionId } = putAction(def, null, { kind: 'sequence', steps: [{ ...step, resultVar: 'delivery' }] });
    if (!actionId) return def;
    const taken = definitionTriggers(withAction);
    return setTriggers(withAction, [...taken, makeTrigger(taken, actionId)]);
}

/** Mail `screenId` to `mail.recipients` at the times of `schedule`: a new action and trigger, or the existing ones changed. */
export function setScreenDelivery(def: AppDefinition, screenId: string, mail: ReportMail, schedule: { cron: string; tz: string }): AppDefinition {
    const found = screenDelivery(def, screenId);
    if (!found) {
        return withMailAction(def, { kind: 'send_view', connectorId: mail.connectorId, screenId, recipients: mail.recipients }, (taken, actionId) => ({ ...newScheduleTrigger(taken, actionId), schedule }));
    }
    const action = def.actions?.[found.actionId];
    const step = onlySendView(action) ?? {};
    const { def: withAction } = putAction(def, found.actionId, { ...action, kind: 'sequence', steps: [{ ...step, connectorId: mail.connectorId, recipients: mail.recipients }] });
    return setTriggers(withAction, definitionTriggers(withAction).map((t) => (t.id === found.triggerId ? { ...t, schedule } : t)));
}

/** Stop mailing `screenId`: its trigger and its action go. */
export function removeScreenDelivery(def: AppDefinition, screenId: string): AppDefinition {
    const found = screenDelivery(def, screenId);
    if (!found) return def;
    const without = setTriggers(def, definitionTriggers(def).filter((t) => t.id !== found.triggerId));
    return removeAction(without, found.actionId);
}

export interface ThresholdSetup { measure: string; op: string; value: number; schedule?: TriggerSchedule }

/** Warn by mail when a measure crosses a limit: an action that mails the measure and its value (content "threshold"), and its trigger. */
export function addThresholdMail(def: AppDefinition, threshold: ThresholdSetup, mail: ReportMail): AppDefinition {
    return withMailAction(
        def,
        { kind: 'send_view', content: 'threshold', connectorId: mail.connectorId, recipients: mail.recipients },
        (taken, actionId) => newThresholdTrigger(taken, actionId, threshold),
    );
}

/** Addresses from what was typed: split on commas, semicolons, spaces and new lines; kept only when they look like one. */
export function parseRecipients(text: string): string[] {
    const out: string[] = [];
    for (const raw of text.split(/[\s,;]+/)) {
        const r = raw.trim();
        const at = r.indexOf('@');
        if (at > 0 && r.indexOf('.', at) > at + 1 && !out.includes(r)) out.push(r);
    }
    return out;
}
