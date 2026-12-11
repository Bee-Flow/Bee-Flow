/**
 * One line in the access audit for every measure a data model save adds, changes or removes,
 * whichever way the model came in: the builder's tools, PUT /api/studio-apps/:id/schema, a
 * template, an import or a Solution. The store's saveDataModel is wrapped once
 * (studioAppDataStore.js), so no path can save a measure without its line.
 *
 *   studio_app_measure_added | studio_app_measure_changed | studio_app_measure_removed
 *   details: { measure: <key>, measureId: <id> }   never a value, a rule or a filter
 *
 * The model before the save is read first; a save that is refused or conflicts writes no line.
 * The audit is best effort: a line that cannot be written never fails the save, which committed.
 *
 * The same wrapper keeps the app's calendar in step through the hooks it is handed
 * (appStudio/dataModel/measureCalendarSave.mts, passed in by studioAppDataStore.js so this store
 * does not reach up into appStudio): a measure or a calendar added or changed on an app whose data is
 * not on Postgres is refused, a change of the calendar's zone is refused until it is
 * confirmed, and a calendar that is made or changed queues the build of `_bf_calendar` once the
 * save committed.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { stableStringify } = nodeRequire('../utils/stableJson') as { stableStringify(v: unknown): string };
const { bestEffort } = nodeRequire('../utils/bestEffort') as { bestEffort(where: string, err: unknown): void };

type Obj = Record<string, unknown>;
export type MeasureAuditAction = 'studio_app_measure_added' | 'studio_app_measure_changed' | 'studio_app_measure_removed';
export type MeasureAuditLine = { action: MeasureAuditAction; measure: string | null; measureId: string | null };

type SaveResult = Obj & { ok?: boolean };
type SaveFn = (appId: string, ownerId: string, model: unknown, opts?: Obj) => Promise<SaveResult>;
export type MeasureAuditDeps = {
    /** The data model as stored now, or null without one. */
    modelOf(appId: string, ownerId: string): Promise<unknown>;
    /** The organisation of the app, for the audit's organisation filter. */
    orgOf(appId: string): Promise<string | null>;
    log(action: MeasureAuditAction, appId: string, actorId: string, details: Obj, orgId: string | null): Promise<void>;
    /** The calendar's part of the save; without it the save leaves the calendar alone. */
    calendar?: CalendarSaveHooks;
};

export type CalendarSaveHooks = {
    /** Throws when the save changes the calendar's zone without its confirmation. */
    check(before: unknown, after: unknown, opts: unknown): void;
    /** Throws when the save adds or changes a measure or the calendar of an app whose data is not on Postgres. */
    engine?(input: { appId: string; before: unknown; after: unknown }): Promise<void>;
    /** After a committed save: queues the build of the calendar table when the calendar changed. */
    after(input: { appId: string; orgId: string | null; before: unknown; after: unknown }): Promise<unknown>;
};

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The measures of a model by id (by key for one without an id). */
function byIdentity(model: unknown): Map<string, Obj> {
    const list = isObject(model) && Array.isArray(model.measures) ? model.measures.filter(isObject) : [];
    const out = new Map<string, Obj>();
    for (const m of list) {
        const id = typeof m.id === 'string' ? m.id : typeof m.key === 'string' ? `key:${m.key}` : null;
        if (id) out.set(id, m);
    }
    return out;
}

const lineOf = (action: MeasureAuditAction, m: Obj): MeasureAuditLine => ({
    action,
    measure: typeof m.key === 'string' ? m.key : null,
    measureId: typeof m.id === 'string' ? m.id : null,
});

/** What a save from `before` to `after` does to the measures: one line per measure it touches. */
export function measureAuditLines(before: unknown, after: unknown): MeasureAuditLine[] {
    const was = byIdentity(before);
    const now = byIdentity(after);
    const out: MeasureAuditLine[] = [];
    for (const [id, m] of now) {
        const prev = was.get(id);
        if (!prev) out.push(lineOf('studio_app_measure_added', m));
        else if (stableStringify(prev) !== stableStringify(m)) out.push(lineOf('studio_app_measure_changed', m));
    }
    for (const [id, m] of was) if (!now.has(id)) out.push(lineOf('studio_app_measure_removed', m));
    return out;
}

function defaultLog(): MeasureAuditDeps['log'] {
    return async (action, appId, actorId, details, orgId) => {
        const audit = nodeRequire('./user/audit') as { logAccessAudit(...a: unknown[]): Promise<void> };
        await audit.logAccessAudit(action, 'studio_app', appId, actorId, null, details, orgId);
    };
}

/** `save` that writes the audit lines of the measures it changed, after it saved. */
export function withMeasureAudit(save: SaveFn, deps: Omit<MeasureAuditDeps, 'log'> & Partial<Pick<MeasureAuditDeps, 'log'>>): SaveFn {
    const log = deps.log ?? defaultLog();
    return async (appId, ownerId, model, opts) => {
        let before: unknown;
        try {
            before = await deps.modelOf(appId, ownerId);
        } catch (err) {
            bestEffort('stores/studioAppMeasureAudit:before', err);
            before = undefined;
        }
        // A change of the calendar's zone is confirmed first (appStudio/dataModel/measureCalendarSave.mts).
        if (before !== undefined) deps.calendar?.check(before, model, opts);
        // Measures and the calendar need the app's data on Postgres; a model not read counts as none.
        await deps.calendar?.engine?.({ appId, before: before ?? null, after: model });
        const res = await save(appId, ownerId, model, opts);
        if (!res || res.ok !== true) return res;
        try {
            // A model before the save that could not be read counts as one without a calendar: a
            // calendar in this save is then built again, rather than left as it was.
            if (deps.calendar) await deps.calendar.after({ appId, orgId: await deps.orgOf(appId), before, after: model });
        } catch (err) {
            bestEffort('stores/studioAppMeasureAudit:calendar', err);
        }
        if (before === undefined) return res;
        const lines = measureAuditLines(before, model);
        if (!lines.length) return res;
        try {
            const orgId = await deps.orgOf(appId);
            for (const line of lines) await log(line.action, appId, ownerId, { measure: line.measure, measureId: line.measureId }, orgId);
        } catch (err) {
            bestEffort('stores/studioAppMeasureAudit:log', err);
        }
        return res;
    };
}
