/**
 * app_set_calendar: the app's calendar (dataModel/calendarValidate.mts) as the builder sets it.
 *
 *   { timeZone?, fiscalYearStartMonth?, weekStart?, firstYear?, lastYear? }   merged over the calendar there is
 *   { remove: true }                                                          the app has no calendar any more
 *
 * A new calendar takes the zone of the app's format (`format.timeZone`) unless the call names one.
 * The answer shows the calendar, its date hierarchies and a few days as the calendar names them,
 * so the builder can check a fiscal year before a chart reads it. A change of zone moves days:
 * the save asks for the user's confirmation (dataModel/measureCalendarSave.mts), which the
 * in-product builder holds as a card; a caller nobody answers for is refused with where a person
 * confirms it. The table itself is built in the background once the save committed.
 */

import { createRequire } from 'node:module';
import { CALENDAR_KEYS, calendarOf, dateHierarchies, todayIn, type Calendar } from '../../core/dataEngine/measures/calendarTable.mts';
import { calendarErrors, calendarChange } from '../dataModel/calendarValidate.mts';
import { DEFAULT_APP_TIME_ZONE } from '../../stores/lib/appTimeZone.mts';
import { pgEngineRefusalOf, type PgEngineRefusal } from '../engineGate.mts';
import { engineRefusalFor } from './measureTools.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Model = Obj & { calendar?: Obj };
type Draft = Obj & { def?: unknown; appId?: string | null; userId: string; dataModel?: unknown; dataModelVersion?: unknown };
type Result = Obj;
type Persisted = Obj & { error?: string };

export type CalendarToolDeps = {
    persist(draft: Draft, next: Model, rebase: (server: Model) => Model | { error: string }): Promise<Persisted>;
    now(): Date;
    /** The engine gate (engineGate.mts); without it the save path still refuses. */
    engine?(appId: string): Promise<PgEngineRefusal | null>;
};

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const modelOf = (draft: Draft): Model => (isObject(draft.dataModel) ? structuredClone(draft.dataModel) as Model : { tables: [] });

function defaultDeps(): CalendarToolDeps {
    const shared = nodeRequire('./dataToolsShared') as {
        persistDataModel(draft: Draft, next: Model, opts: { rebase: (m: Model) => unknown }): Promise<Persisted>;
        dataModelPersistError(p: Persisted): Result | null;
    };
    const { canonicalizeDataModel } = nodeRequire('../dataModel/canonicalize') as { canonicalizeDataModel(m: unknown): { model: Model } };
    return {
        persist: async (draft, next, rebase) => {
            const persisted = await shared.persistDataModel(draft, canonicalizeDataModel(next).model, { rebase: (m) => { const r = rebase(m); return 'error' in r ? r : canonicalizeDataModel(r).model; } });
            return shared.dataModelPersistError(persisted) ?? persisted;
        },
        now: () => new Date(),
        engine: (appId) => pgEngineRefusalOf(appId),
    };
}

/** The zone of the app's format, the zone a new calendar starts from. */
function formatZone(def: unknown): string {
    const format = isObject(def) && isObject(def.format) ? def.format : null;
    return format && typeof format.timeZone === 'string' && format.timeZone ? format.timeZone : DEFAULT_APP_TIME_ZONE;
}

/** The calendar the call asks for, over the one there is (or a new one in the format's zone). */
function nextCalendar(current: unknown, args: Obj, def: unknown): Obj {
    const base: Obj = isObject(current) ? { ...current } : { timeZone: formatZone(def) };
    for (const key of CALENDAR_KEYS) if (args[key] !== undefined) base[key] = args[key];
    return base;
}

const two = (n: number): string => String(n).padStart(2, '0');

/** A day as the calendar names it: its month, its fiscal year, quarter and period. */
function dayKeys(day: string, cal: Calendar): Obj {
    const y = Number(day.slice(0, 4));
    const m = Number(day.slice(5, 7));
    const fy = m >= cal.fiscalYearStartMonth ? y : y - 1;
    const fp = ((m - cal.fiscalYearStartMonth + 12) % 12) + 1;
    const fq = Math.floor((fp - 1) / 3) + 1;
    return { date: day, month: `${y}-${two(m)}`, fiscalYear: `FY${fy}`, fiscalQuarter: `FY${fy}-Q${fq}`, fiscalPeriod: `FY${fy}-P${two(fp)}` };
}

/** Today, the first day of its fiscal year and the last day of the year before, as the calendar names them. */
function sampleDays(cal: Calendar, now: Date): Obj[] {
    const today = todayIn(cal.timeZone, now);
    const keys = dayKeys(today, cal);
    const fy = Number(String(keys.fiscalYear).slice(2));
    const start = `${fy}-${two(cal.fiscalYearStartMonth)}-01`;
    const before = new Date(Date.UTC(fy, cal.fiscalYearStartMonth - 1, 0)).toISOString().slice(0, 10);
    return [dayKeys(today, cal), dayKeys(start, cal), dayKeys(before, cal)];
}

function withCalendar(model: Model, calendar: Obj | null): Model {
    const { calendar: _old, ...rest } = model;
    return calendar ? { ...rest, calendar } : rest;
}

export async function applySetCalendar(draftWrap: Draft, args: unknown, deps: CalendarToolDeps = defaultDeps()): Promise<Result> {
    if (!isObject(args)) return { error: 'Pass { timeZone?, fiscalYearStartMonth?, weekStart?, firstYear?, lastYear? }, or { remove: true }.' };
    const before = modelOf(draftWrap);
    const remove = args.remove === true;
    const calendar = remove ? null : nextCalendar(before.calendar, args, draftWrap.def);
    const next = withCalendar(before, calendar);
    const errors = calendarErrors(next, deps.now());
    if (errors.length) return { error: 'The calendar cannot be saved: fix each point, then call again.', errors };
    const change = calendarChange(before, next);
    if (!change.changed && !change.removed) return { calendar, unchanged: true, hierarchies: dateHierarchies(next) };
    // The calendar is built by Postgres statements: an app still on SQLite is told how to move (removing it is always allowed).
    const engine = remove ? null : await engineRefusalFor(draftWrap, deps.engine);
    if (engine) return engine;
    const persisted = await deps.persist(draftWrap, next, (server) => withCalendar(server, remove ? null : nextCalendar(server.calendar, args, draftWrap.def)));
    if (persisted.error) return persisted as Result;
    const cal = calendarOf(next, deps.now());
    return {
        calendar,
        ...(change.zoneChanged ? { zoneChanged: { from: change.from, to: change.to } } : {}),
        hierarchies: dateHierarchies(next),
        ...(cal ? { sampleDays: sampleDays(cal, deps.now()), note: 'The calendar table is built in the background; a report reads it in a moment.' } : { note: 'The app has no calendar now.' }),
        modelVersion: draftWrap.dataModelVersion,
    };
}
