/**
 * The data job `calendar`: it builds `_bf_calendar` in the app's own schema from `model.calendar`
 * (core/dataEngine/measures/calendarTable.mts), in one app transaction, so a read never sees half
 * a calendar. Queued by a save that makes or changes the calendar (dataModel/measureCalendarSave.mts)
 * and by a measure read that finds no calendar table, or one built from other settings than the
 * model holds now (its stamp, calendarTable.mts; measureRead.mts); the queue keeps one
 * job per app at a time (`table_id` `_bf_calendar`). A model without a calendar drops the table.
 *
 * The table holds days, no personal data: it is in the erase register as such, so the check that
 * every `_bf_` table of an app's schema is accounted for knows it.
 */

import { createRequire } from 'node:module';
import { calendarOf, calendarBuildStatements, calendarStamp, CALENDAR_TABLE } from '../core/dataEngine/measures/calendarTable.mts';
import { CALENDAR_JOB } from './dataModel/measureCalendarSave.mts';
import { registerJobKind, type JobAnswer } from './warehouse/jobKinds.mts';
import { registerCopy, type TxRun } from './warehouse/erase.mts';
import type { ClaimedJob } from '../stores/studioAppData/dataJobQueue.mts';

const nodeRequire = createRequire(import.meta.url);

export type CalendarApp = { id: string; userId: string };
export type CalendarDeps = {
    appOf(appId: string): Promise<CalendarApp | null>;
    modelOf(app: CalendarApp): Promise<unknown>;
    transaction<T>(app: CalendarApp, fn: (run: TxRun) => Promise<T>): Promise<T>;
};

/** Builds (or drops) the app's calendar table. */
export async function runCalendarJob(job: ClaimedJob, deps: CalendarDeps = realCalendarDeps()): Promise<JobAnswer> {
    const app = await deps.appOf(job.appId);
    if (!app) return { status: 'cancelled', errorCode: 'app_gone', error: 'The app no longer exists.' };
    const model = await deps.modelOf(app);
    const cal = calendarOf(model);
    if (!cal) {
        await deps.transaction(app, (run) => run(`DROP TABLE IF EXISTS "${CALENDAR_TABLE}"`));
        return { status: 'done' };
    }
    const days = await deps.transaction(app, async (run) => {
        // The stamp tells a read which settings this table was built from (measureRead.mts).
        for (const statement of calendarBuildStatements(cal, calendarStamp(model))) await run(statement);
        const counted = await run(`SELECT COUNT(*) AS n FROM "${CALENDAR_TABLE}"`);
        return Number(counted.rows[0]?.n ?? 0);
    });
    return { status: 'done', rowsIn: days, inserted: days };
}

export function realCalendarDeps(): CalendarDeps {
    type Store = { getStudioApp(id: string): Promise<CalendarApp | null> };
    type DataStore = { getDataModel(appId: string, ownerId: string): Promise<{ model?: unknown } | null> };
    type DbStore = { transaction<T>(ownerId: string, appId: string, opts: { kind: string }, fn: (run: TxRun) => Promise<T>): Promise<T> };
    return {
        appOf: (appId) => (nodeRequire('../stores/studioAppStore') as Store).getStudioApp(appId),
        modelOf: async (app) => (await (nodeRequire('../stores/studioAppDataStore') as DataStore).getDataModel(app.id, app.userId))?.model ?? null,
        transaction: (app, fn) => (nodeRequire('../stores/studioAppDbStore') as DbStore).transaction(app.userId, app.id, { kind: 'load' }, fn),
    };
}

registerCopy({
    name: 'calendar',
    owner: 'appStudio/measureCalendar.mts',
    where: 'app_schema',
    matches: (tableName) => tableName === CALENDAR_TABLE,
    personal: false,
    retention: { reason: 'Days of the app\'s calendar, built from its data model; no personal data. Rebuilt on every change of the calendar.' },
});

registerJobKind({ kind: CALENDAR_JOB, lane: 'write', owner: 'appStudio/measureCalendar.mts', needsWarehouse: false, run: (job) => runCalendarJob(job) });
