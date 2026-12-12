/**
 * What a data model save does about the app's calendar (calendarValidate.mts), on every path a
 * model is saved by (stores/studioAppMeasureAudit.mts wraps the store's saveDataModel once):
 *
 *   - a change of `calendar.timeZone` moves the app's days, so it asks for a confirmation first:
 *     a 409 `golive.needs_ack` with one line, key `calendar.timeZone`, that the data model editor
 *     shows and answers like a line of the check before publication (`goLiveAcks`). The in-product
 *     builder holds the call for the user's confirmation (goLive/saveScope.mts); a caller nobody
 *     answers for (MCP, an import) is told that a person confirms it in the app editor.
 *   - a measure or a calendar that is added or changed on an app whose data is still on SQLite is
 *     refused (`checkMeasureEngine`, the engine gate's `engine_pg_required`)
 *   - a calendar that is made or changed (its zone included) queues the data job `calendar`, which
 *     rebuilds `_bf_calendar` (appStudio/measureCalendar.mts). Aggregate tables and model tables
 *     built from dates join this rebuild once they exist.
 */

import { createRequire } from 'node:module';
import { calendarChange } from './calendarValidate.mts';
import { saveScope } from '../goLive/saveScope.mts';
import { CALENDAR_TABLE } from '../../core/dataEngine/measures/calendarTable.mts';
import { pgEngineRefusalOf, type PgEngineRefusal } from '../engineGate.mts';

const nodeRequire = createRequire(import.meta.url);
const { stableStringify } = nodeRequire('../../utils/stableJson') as { stableStringify(v: unknown): string };
const { storeError } =nodeRequire('../../stores/lib/storeError') as { storeError(status: number, code: string, message: string, details?: Record<string, unknown>): Error };

export const CALENDAR_JOB = 'calendar';
/** The acknowledgement a change of the calendar's zone needs. */
export const ZONE_ACK = 'calendar.timeZone';

const PERSON_IN_EDITOR = 'Only a person can confirm this, in the app editor: open the data model there and save the change.';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The acknowledgements of this save: the person's own (`opts.goLive.acks`), or those of a confirmed builder call. */
function acksOf(opts: unknown): string[] {
    const goLive = isObject(opts) && isObject(opts.goLive) ? opts.goLive : null;
    if (goLive && Array.isArray(goLive.acks)) return goLive.acks.filter((a): a is string => typeof a === 'string');
    const scope = saveScope();
    return scope?.kind === 'confirmed' ? scope.acks : [];
}

/** Throws the 409 that asks to confirm a change of the calendar's zone, unless the save carries the acknowledgement. */
export function checkZoneChange(before: unknown, after: unknown, opts: unknown): void {
    const change = calendarChange(before, after);
    if (!change.zoneChanged || acksOf(opts).includes(ZONE_ACK)) return;
    const text = `The calendar's time zone changes from ${String(change.from)} to ${String(change.to)}: every date is counted as a day in the new zone, `
        + 'so totals per day, month and year can move, and the calendar is built again.';
    const line = { key: ZONE_ACK, code: 'calendar_zone_change', need: 'ack', text };
    const scope = saveScope();
    if (scope?.kind === 'builder') scope.refusal = { code: 'golive.needs_ack', message: text, outcome: 'needs_ack', missingAcks: [ZONE_ACK], lines: [line] };
    const message = scope?.kind === 'builder' ? `${text} Confirm the change to save it.` : `${text} ${PERSON_IN_EDITOR}`;
    throw storeError(409, 'golive.needs_ack', message, { outcome: 'needs_ack', lines: [line], missingAcks: [ZONE_ACK], missingReasons: [] });
}

/** The measures of a model by id (by key for one without an id), each as one stable text. */
function measureTexts(model: unknown): Map<string, string> {
    const list = isObject(model) && Array.isArray(model.measures) ? model.measures.filter(isObject) : [];
    const out = new Map<string, string>();
    for (const m of list) out.set(typeof m.id === 'string' ? m.id : `key:${String(m.key)}`, stableStringify(m));
    return out;
}

/**
 * True when the save from `before` to `after` adds or changes a measure, or makes or changes the
 * calendar. Removing one is not new work: an app on SQLite can always be cleaned up.
 */
export function addsMeasureWork(before: unknown, after: unknown): boolean {
    const cal = calendarChange(before, after);
    if (cal.created || cal.changed) return true;
    const was = measureTexts(before);
    for (const [id, text] of measureTexts(after)) if (was.get(id) !== text) return true;
    return false;
}

/**
 * Measures and the calendar read and build on Postgres only: the calendar's build runs Postgres
 * statements, and every measure read is refused on SQLite. A save that adds or changes either on
 * an app whose data is still on SQLite is refused with the engine gate's own sentence
 * (engineGate.mts `engine_pg_required`: how to move the data, or that the server keeps app data
 * in SQLite), before anything is written, on every path a model is saved by.
 */
export async function checkMeasureEngine(
    input: { appId: string; before: unknown; after: unknown }, refusalOf: (appId: string) => Promise<PgEngineRefusal | null> = (id) => pgEngineRefusalOf(id),
): Promise<void> {
    if (!addsMeasureWork(input.before, input.after)) return;
    const refusal = await refusalOf(input.appId);
    if (refusal) throw storeError(refusal.status, refusal.code, refusal.message, { ...refusal.details });
}

export type QueueCalendar =(input: { appId: string; orgId: string | null; trigger: string }) => Promise<unknown>;

/** Queues the data job that builds `_bf_calendar` for the app (one queued job per app at a time). */
export const queueCalendarBuild: QueueCalendar = async ({ appId, orgId, trigger }) => {
    const { dataJobQueue } = nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts');
    return dataJobQueue().enqueue({ appId, orgId, tableId: CALENDAR_TABLE, kind: CALENDAR_JOB, lane: 'write', trigger });
};

/** After a committed save: a calendar made or changed is built (again). True when a build was queued. */
export async function afterCalendarSave(
    input: { appId: string; orgId: string | null; before: unknown; after: unknown }, queue: QueueCalendar = queueCalendarBuild,
): Promise<boolean> {
    const change = calendarChange(input.before, input.after);
    if (!change.changed) return false;
    await queue({ appId: input.appId, orgId: input.orgId, trigger: change.zoneChanged ? 'calendar_zone' : 'calendar_saved' });
    return true;
}
