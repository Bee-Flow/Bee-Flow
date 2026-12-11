/**
 * The ports of the change route of a field (./fieldChangeRoute.mts) and their defaults: the stores
 * of the data model, the draft, the live version, its watch, the backfill job, the code of the
 * code components and the saved tests. The route takes them as `deps`, so its tests fake them.
 */

import { createRequire } from 'node:module';
import type { CodeTexts, PlaceTest } from './fieldChangePlaces.mts';
import type { Queryable } from '../../stores/studioAppData/restorePointStore.mts';

const nodeRequire = createRequire(import.meta.url);

export type Obj = Record<string, unknown>;
export type App = { id: string; userId: string; organizationId?: string | null };
export type Field = Obj & { id: string; key: string; name?: string; type?: string };
export type Table = Obj & { id: string; key: string; name?: string; fields: Field[]; derive?: unknown };
export type Model = Obj & { tables?: unknown[] };

/** What changes: the type, the rules a field gets at the finish, or a new stored rule. */
export type FieldChange = { type?: string; required?: boolean; unique?: boolean; computed?: { expr: string; stored?: boolean }; key?: string; name?: string };

export type SaveResult = Obj & { ok?: boolean; conflict?: boolean; invalid?: boolean; errors?: unknown; version?: number };
type Job = { jobId: string; status: string; rows?: number; done?: number; errors?: number } | null;
type DryRun = { rows: number; wouldChange: number; errors: number; total: number };
type Live = { isPublished: boolean; publishedDefinition: unknown; publishedVersion: number | null } | null;
type Watch = { status: string; version: number | null; startedAt: string; endsAt?: string | null } | null;

export type RouteDeps = {
    db: () => Queryable;
    changes: typeof import('../../stores/studioAppData/fieldChangeStore.mts');
    getModel: (app: App) => Promise<{ model: Model; modelVersion: number } | null>;
    save: (app: App, model: Model, opts: Obj) => Promise<SaveResult>;
    getDraft: (app: App) => Promise<unknown>;
    rewriteDraft: (app: App, rewrite: (def: Obj) => Obj) => Promise<{ version: number } | null>;
    live: (app: App) => Promise<Live>;
    latestWatch: (appId: string) => Promise<Watch>;
    busy: (app: App, model: Model, tableKey: string) => Promise<boolean>;
    dryRun: (ctx: { app: App; model: Model; table: Table }, rules: Obj[], stored: Table) => Promise<DryRun>;
    startFill: (ctx: { app: App; model: Model; table: Table }) => Promise<{ jobId: string; finished?: Promise<void> }>;
    job: (app: App, table: Table) => Promise<Job>;
    /** What the table's stored derived values may lack (derive/deriveBackfill.mts backfillPending). */
    pending: (app: App, table: Table) => Promise<{ rulesChanged: boolean; stale: boolean }>;
    /** STUDIO_APP_WATCH_HOURS: 0 means no watch after a go-live, so the finish waits for none. */
    watchHours: () => number;
    /** STUDIO_APP_RESTORE_POINT_DAYS: how long the old field's values are kept after the finish. */
    keepDays: () => number;
    /** The text of each code component's files (./fieldChangePlaces.mts reads whether they name the field). */
    codeTexts: (app: App, def: unknown) => Promise<CodeTexts>;
    /** The saved tests of the app (their spec may name the field). */
    tests: (app: App) => Promise<PlaceTest[]>;
};

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

// ── Defaults ───────────────────────────────────────────────────────────────

export function defaultRouteDeps(): RouteDeps {
    const core = () => nodeRequire('../../db') as { withTransaction: <T>(fn: (c: Queryable) => Promise<T>) => Promise<T> };
    const db = (): Queryable => (nodeRequire('../../stores/studioAppData/restorePointStore.mts') as typeof import('../../stores/studioAppData/restorePointStore.mts')).coreDb();
    const data = () => nodeRequire('../../stores/studioAppDataStore') as {
        getDataModel: (a: string, o: string) => Promise<{ model: Model; modelVersion: number } | null>;
        saveDataModel: (a: string, o: string, m: Model, opts: Obj) => Promise<SaveResult>;
    };
    const apps = () => nodeRequire('../../stores/studioAppStore') as {
        getStudioApp: (id: string) => Promise<(Obj & { definition?: unknown; isPublished?: boolean; publishedDefinition?: unknown; publishedVersion?: number | null }) | null>;
        rewriteDefinitionWith: (c: Queryable, id: string, owner: string, fn: (d: Obj) => Obj) => Promise<{ version: number } | null>;
    };
    const backfill = () => nodeRequire('../derive/deriveBackfill.mts') as typeof import('../derive/deriveBackfill.mts');
    type DeriveCtx = Parameters<typeof import('../derive/deriveBackfill.mts').startBackfill>[0];
    return {
        db,
        changes: nodeRequire('../../stores/studioAppData/fieldChangeStore.mts') as RouteDeps['changes'],
        getModel: (app) => data().getDataModel(app.id, app.userId),
        save: (app, model, opts) => data().saveDataModel(app.id, app.userId, model, opts),
        getDraft: async (app) => (await apps().getStudioApp(app.id))?.definition ?? {},
        rewriteDraft: (app, fn) => core().withTransaction((c) => apps().rewriteDefinitionWith(c, app.id, app.userId, fn)),
        live: async (app) => {
            const a = await apps().getStudioApp(app.id);
            return a ? { isPublished: !!a.isPublished, publishedDefinition: a.publishedDefinition ?? null, publishedVersion: a.publishedVersion ?? null } : null;
        },
        latestWatch: (appId) => (nodeRequire('../../stores/studioApp/goLiveWatch.mts') as typeof import('../../stores/studioApp/goLiveWatch.mts')).goLiveWatchStore().latestWatch(appId),
        busy: async (app, model, tableKey) => {
            const { busyTables } = nodeRequire('../../stores/studioAppData/tableBusy.mts') as typeof import('../../stores/studioAppData/tableBusy.mts');
            return (await busyTables(db() as never, app.id, model, [tableKey])).length > 0;
        },
        dryRun: (ctx, rules, stored) => backfill().dryRunBackfill(ctx as unknown as DeriveCtx, { rules: rules as never, stored: stored as never, sample: 0 }),
        startFill: (ctx) => backfill().startBackfill(ctx as unknown as DeriveCtx),
        job: (app, table) => backfill().backfillStatus({ app, table } as unknown as DeriveCtx),
        pending: (app, table) => backfill().backfillPending({ app, table } as unknown as DeriveCtx),
        watchHours: () => (nodeRequire('./watch.mts') as typeof import('./watch.mts')).watchLimits().hours,
        keepDays: () => (nodeRequire('./restorePoints.mts') as typeof import('./restorePoints.mts')).restorePointDays(),
        codeTexts: (app, def) => codeTextsOf(app.id, def),
        tests: async (app) => {
            const { defaultStore } = nodeRequire('../appTests/runTests.mts') as typeof import('../appTests/runTests.mts');
            return (await defaultStore().listTests(app.id)).map((t) => ({ id: t.id, name: t.name, spec: t.spec }));
        },
    };
}

/**
 * The text of the files of each code component the definition declares (the folder of its entry
 * file), from the app's code: whether the code names a field. Null when the code cannot be read.
 */
export async function codeTextsOf(appId: string, def: unknown): Promise<CodeTexts> {
    const decls = isObj(def) && isObj(def.codeComponents) ? def.codeComponents : {};
    const names = Object.keys(decls).filter((n) => isObj(decls[n]) && typeof (decls[n] as Obj).entry === 'string');
    if (!names.length) return {};
    try {
        const { codeStore } = nodeRequire('../../stores/studioAppCode/index.mts') as typeof import('../../stores/studioAppCode/index.mts');
        const files = await codeStore().listFiles(appId);
        const out: Record<string, string> = {};
        for (const name of names) {
            const entry = String((decls[name] as Obj).entry);
            const dir = entry.slice(0, entry.lastIndexOf('/') + 1);
            const texts = await Promise.all(files.filter((f) => f.path.startsWith(dir)).map(async (f) => (await codeStore().readFile(appId, f.path))?.text ?? ''));
            out[name] = texts.join('\n');
        }
        return out;
    } catch {
        return null;
    }
}

/**
 * The reads one poll of the list shares: the draft, the live version, the watch, the code and the
 * tests are the same for every route and for the old and the new field, so each is read once.
 */
export function onePoll(deps: RouteDeps): RouteDeps {
    const memo = new Map<unknown, Promise<unknown>>();
    function once<T>(key: unknown, read: () => Promise<T>): Promise<T> {
        if (!memo.has(key)) memo.set(key, read());
        return memo.get(key) as Promise<T>;
    }
    const codeKeys = new Map<unknown, object>();
    const codeKey = (def: unknown): object => {
        if (!codeKeys.has(def)) codeKeys.set(def, {});
        return codeKeys.get(def) as object;
    };
    return {
        ...deps,
        getDraft: (app) => once('draft', () => deps.getDraft(app)),
        live: (app) => once('live', () => deps.live(app)),
        latestWatch: (appId) => once('watch', () => deps.latestWatch(appId)),
        tests: (app) => once('tests', () => deps.tests(app)),
        codeTexts: (app, def) => once(codeKey(def), () => deps.codeTexts(app, def)),
    };
}
