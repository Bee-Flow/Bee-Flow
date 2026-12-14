/**
 * What the warehouse routes do (routes/studioWarehouse.mts), apart from the HTTP: the overview of
 * an app's sources and raw tables with their runs, a load asked for by hand, the owner's
 * confirmation and pause of a source, an erase, and an organisation's declaration. Every
 * dependency is injectable, so the tests drive it without a server.
 *
 * A load asked for by hand passes what a claim asks (dataJobs.mts) before it is queued, so the
 * owner hears why at once instead of finding a waiting run: the warehouse is available to the
 * organisation, the app's data is on Postgres, the source is confirmed by its current owner and
 * not paused. The worker asks all of it again when it claims the run.
 *
 * Nothing here reads a row of a raw table: the overview counts rows, an erase deletes them.
 */

import { createRequire } from 'node:module';

import { isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import type { DataJobQueue, DataRun } from '../../stores/studioAppData/dataJobQueue.mts';
import { pgEngineRefusal } from '../engineGate.mts';
import { auditWarehouse } from './audit.mts';
import { usedByOf, type UsedByItem } from './dataModelView.mts';
import { eraseKeysIn, eraseSubjectIn, type SubjectPoint, type TxRun } from './erase.mts';
import { groupSchedules, type GroupSchedule } from '../dataModel/groupGate.mts';
import { freshnessOf, freshnessTargetOf, minPollSeconds, sourceLagNow, type Freshness } from './freshness.mts';
import { ensureHiddenTables } from './hiddenTables.mts';
import { liveSideOf, tableWasLive, type LiveSide } from './liveTable.mts';
import { refusalProblem, withProblem, type RunProblem } from './runProblem.mts';
import { queueAfterErase } from './refreshRun.mts';
import { originOf, type SourceOrigin } from './sourceOrigin.mts';
import { sourceBlock, type SourceBlock, type SourceStates } from './sourceState.mts';
import { formatOf, type ValueFormat } from './valueFormats.mts';
import { searchFieldsOf } from './personalKeys.mts';
import { DECLARATION, DECLARATION_VERSION, acceptDeclaration, warehouseAvailability, type Availability, type ConsentRow } from './warehouseSwitch.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** An app as the warehouse routes see it; `definition`: its draft, for what of its screens reads a raw table. */
export type WhApp = { id: string; userId: string; organizationId?: string | null; definition?: unknown };

export interface ServiceDeps {
    getModel(app: WhApp): Promise<Obj | null>;
    availability(orgId: string | null): Promise<Availability>;
    appEngine(appId: string): Promise<string | null>;
    serverEngine(): string;
    queue: Pick<DataJobQueue, 'enqueue' | 'listRuns' | 'cancelQueued'>;
    states: Pick<SourceStates, 'statesOf' | 'confirm' | 'setPaused' | 'syncSchedules'>;
    rowCounts(app: WhApp): Promise<Record<string, number>>;
    transaction<T>(app: WhApp, fn: (run: TxRun) => Promise<T>): Promise<T>;
    /** After an erase committed that took rows from the raw table or a copy of it: the table's row count and data version follow. */
    afterErase(app: WhApp, model: Obj, tableKey: string, removed: number): Promise<void>;
    audit: typeof auditWarehouse;
    accept(orgId: string, userId: string): Promise<ConsentRow | null>;
    /** What is live of the app (liveTable.mts); absent: nothing is. */
    live?(app: WhApp): Promise<LiveSide>;
    /** The open restore points of a table with the fields in them that named a person; absent: none. */
    subjectPoints?(app: WhApp, tableId: string): Promise<SubjectPoint[]>;
    /** The addresses of the app's push inboxes by source id; absent: none made. */
    inboxPaths?(appId: string): Promise<Map<string, string>>;
    /** The age of the oldest waiting event of each push source (inbox.mts waitingAges); null or absent: not known. */
    waitingAges?(app: WhApp, sourceIds: readonly string[]): Promise<Map<string, number> | null>;
}

/** A run as the Sources tab shows it: with what went wrong as a sentence (runProblem.mts). */
export type RunView = DataRun & { problem: RunProblem | null };

export type SourceView = {
    groupSchedule?: GroupSchedule;
    id: string; name: string; kind: string; target: string; strategy: string; everyMinutes: number | null;
    confirmed: boolean; confirmedAt: string | null; paused: boolean; pausedReason: string | null;
    block: SourceBlock; lastRun: RunView | null;
    /** What reads its raw table besides the source: relations, measures, and screens of the draft. */
    usedBy: UsedByItem[];
    /** Where it reads and with which saved connection: what a confirmation is for. */
    origin: SourceOrigin;
    /** Its raw table was part of the published app: removing it asks a reason (liveTable.mts). */
    wasLive: boolean;
    /** How the source writes the dates and numbers of a column (valueFormats.mts), by column key. */
    formats: Record<string, ValueFormat>;
    /** How far behind its source the table is now, and the goal the owner set (freshness.mts); `state` is `none` without a goal. */
    freshness: Freshness;
    /** A push source: the address of its inbox once the owner made one (never the secret). */
    inboxPath: string | null;
};

export type DeclarationView = { text: string; version: number; tier: string; required: boolean; accepted: boolean; acceptedAt: string | null };

export type WarehouseView = {
    /** The app's organisation: whose declaration counts (its administrator accepts it). */
    orgId: string | null;
    available: { ok: boolean; code: string | null; message: string | null };
    declaration: DeclarationView;
    engine: { ok: boolean; message: string | null };
    sources: SourceView[];
    tables: TableView[];
    /** The least seconds between two scheduled loads of a source (STUDIO_WH_MIN_POLL_SECONDS). */
    minPollSeconds: number;
};

/** A raw table as the Sources tab shows it; `personalByName`: the columns whose name says they hold personal data, with the kind. */
export type TableView = { id: string; key: string; name: string; rows: number | null; subjectFields: string[]; fields: Array<{ key: string; type: string }>; personalByName: Record<string, string> };

const tablesOf = (model: Obj | null): Obj[] => (model && Array.isArray(model.tables) ? (model.tables as unknown[]).filter(isObject) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

function declarationOf(avail: Availability): DeclarationView {
    const accepted = avail.consent !== null && avail.consent.statementVersion >= DECLARATION_VERSION;
    return { text: DECLARATION, version: DECLARATION_VERSION, tier: avail.tier, required: avail.tier === 'zk', accepted, acceptedAt: accepted ? avail.consent?.acceptedAt ?? null : null };
}

/** The formats a load block names, each checked (valueFormats.mts formatOf). */
function formatsOf(load: Obj): Record<string, ValueFormat> {
    const named = isObject(load.formats) ? Object.keys(load.formats) : [];
    const out: Record<string, ValueFormat> = {};
    for (const key of named) { const f = formatOf(load, key); if (f) out[key] = f; }
    return out;
}

type SourceStateRow = Awaited<ReturnType<SourceStates['statesOf']>> extends Map<string, infer S> ? S | undefined : never;
/** What a source's view is made from besides the source itself. */
type SourceContext = { groupSchedule?: GroupSchedule; state: SourceStateRow; ownerId: string; lastRun: DataRun | null; lastDone: DataRun | null; inboxPath: string | null; waiting: number | null; model: Obj | null; side: LiveSide; definition?: unknown };

function sourceView(c: Obj, { groupSchedule, state, ownerId, lastRun, lastDone, inboxPath, waiting, model, side, definition }: SourceContext): SourceView {
    const load = c.load as Obj;
    const schedule = isObject(load.schedule) ? Number(load.schedule.everyMinutes) : NaN;
    return {
        id: str(c.id), name: str(c.name, str(c.id)), kind: str(c.kind), target: str(load.target), strategy: str(load.strategy, 'full'),
        ...(groupSchedule && { groupSchedule }),
        everyMinutes: Number.isFinite(schedule) && schedule > 0 ? schedule : null,
        confirmed: !!state && state.confirmedOwner === ownerId, confirmedAt: state?.confirmedAt ?? null,
        paused: state?.paused === true, pausedReason: state?.pausedReason ?? null,
        block: sourceBlock(state, ownerId), lastRun: lastRun ? withProblem(lastRun) : null,
        usedBy: usedByOf(model, str(load.target), definition), origin: originOf(c),
        wasLive: tableWasLive(side, model, str(tablesOf(model).find((t) => t.id === load.target)?.key)),
        formats: formatsOf(load),
        freshness: freshnessOf(sourceLagNow({ push: c.kind === 'push', lastDone, oldestWaitingSeconds: waiting }, Date.now()), freshnessTargetOf(c)),
        inboxPath,
    };
}

/**
 * The kind of personal data a column's name says ("email", "telefoon"), by column key: those
 * columns count as personal wherever the AI reads the table (aiDataPayload.mts, by names), so the
 * Settings form shows them as found, the way the wizard does, and never as a mark to take away.
 */
function personalByName(fields: readonly Obj[]): Record<string, string> {
    const { kindFromName } = nodeRequire('../../core/privacy/personalColumns') as { kindFromName: (f: unknown) => string | null };
    const out: Record<string, string> = {};
    for (const f of fields) { const kind = kindFromName({ key: f.key, name: f.name }); if (kind) out[str(f.key)] = kind; }
    return out;
}

function tableView(t: Obj, counts: Record<string, number>): TableView {
    const fields = (Array.isArray(t.fields) ? t.fields : []).filter(isObject);
    return {
        id: str(t.id), key: str(t.key), name: str(t.name, str(t.key)),
        rows: Object.prototype.hasOwnProperty.call(counts, str(t.key)) ? counts[str(t.key)] : null,
        subjectFields: Array.isArray(t.subjectFields) ? t.subjectFields.map(String) : [],
        fields: fields.map((f) => ({ key: str(f.key), name: str(f.name, str(f.key)), type: str(f.type, 'text') })),
        personalByName: personalByName(fields),
    };
}

/** How long the oldest event of each push source of the app has waited (seconds; null: none pushes or it cannot be read). */
async function pushWaiting(app: WhApp, model: Obj | null, deps: ServiceDeps): Promise<Map<string, number> | null> {
    const pushIds = loadSources(model).filter((c) => c.kind === 'push').map((c) => str(c.id));
    return pushIds.length && deps.waitingAges ? deps.waitingAges(app, pushIds) : null;
}

/** The warehouse of an app as its owner sees it: availability, the declaration, the sources with their last run, the raw tables with their row counts. */
export async function warehouseOverview(app: WhApp, deps: ServiceDeps = realServiceDeps()): Promise<WarehouseView> {
    const [model, avail, engine, states, runs, counts, side] = await Promise.all([
        deps.getModel(app), deps.availability(app.organizationId ?? null), deps.appEngine(app.id),
        deps.states.statesOf(app.id), deps.queue.listRuns(app.id, { kind: 'load', limit: 200 }), deps.rowCounts(app),
        deps.live ? deps.live(app) : Promise.resolve<LiveSide>({ published: false, model: null }),
    ]);
    const limits = groupSchedules(model);
    const lastBySource = new Map<string, DataRun>();
    const doneBySource = new Map<string, DataRun>();
    for (const r of runs) {
        if (!r.sourceId) continue;
        if (!lastBySource.has(r.sourceId)) lastBySource.set(r.sourceId, r);
        if (!doneBySource.has(r.sourceId) && r.status === 'done' && !r.truncated) doneBySource.set(r.sourceId, r);
    }
    const inboxes = deps.inboxPaths ? await deps.inboxPaths(app.id) : new Map<string, string>();
    const waiting = await pushWaiting(app, model, deps);
    const refusal = pgEngineRefusal(engine, deps.serverEngine());
    return {
        orgId: app.organizationId ?? null,
        available: avail.ok ? { ok: true, code: null, message: null } : { ok: false, code: avail.code, message: avail.message },
        declaration: declarationOf(avail),
        engine: { ok: !refusal, message: refusal ? refusal.message : null },
        sources: loadSources(model).map((c) => sourceView(c, {
            groupSchedule: limits.get(str(c.id)), state: states.get(str(c.id)), ownerId: app.userId, lastRun: lastBySource.get(str(c.id)) ?? null, lastDone: doneBySource.get(str(c.id)) ?? null,
            inboxPath: inboxes.get(str(c.id)) ?? null, waiting: waiting?.get(str(c.id)) ?? null, model, side, definition: app.definition,
        })),
        tables: tablesOf(model).filter(isRawTable).map((t) => tableView(t, counts)),
        minPollSeconds: minPollSeconds(),
    };
}

/** The runs of the app's data jobs, newest first: of one source, or all; each with what went wrong as a sentence. */
export async function warehouseRuns(app: WhApp, o: { sourceId?: string | null; limit?: number }, deps: ServiceDeps = realServiceDeps()): Promise<RunView[]> {
    return (await deps.queue.listRuns(app.id, { sourceId: o.sourceId ?? null, limit: o.limit ?? 50 })).map(withProblem);
}

async function sourceOf(app: WhApp, sourceId: string, deps: ServiceDeps): Promise<{ model: Obj; source: Obj }> {
    const model = await deps.getModel(app);
    const source = loadSources(model).find((c) => c.id === sourceId);
    if (!model || !source) throw new HttpError(404, 'source_not_found', 'This app has no source with that id.', { problem: refusalProblem('source_not_found') });
    return { model, source };
}

/** A refused load as a 409 that carries what went wrong as a sentence the screen translates (runProblem.mts). */
function refused(code: string, message: string): Error {
    const problem = refusalProblem(code);
    return new HttpError(409, code, message, problem ? { problem } : undefined);
}

/** A load of the source asked for by hand: 202 with the queued run (or the one already waiting). */
export async function runSourceNow(app: WhApp, sourceId: string, userId: string, deps: ServiceDeps = realServiceDeps()): Promise<{ jobId: string; existing: boolean }> {
    const { source } = await sourceOf(app, sourceId, deps);
    const avail = await deps.availability(app.organizationId ?? null);
    if (!avail.ok) throw refused(avail.code, avail.message);
    const refusal = pgEngineRefusal(await deps.appEngine(app.id), deps.serverEngine());
    if (refusal) throw refused(refusal.code, refusal.message);
    const block = sourceBlock((await deps.states.statesOf(app.id)).get(sourceId), app.userId);
    if (block === 'unconfirmed') throw refused('source_unconfirmed', 'Confirm this source first: a load runs as you, the owner of the app, with your connection.');
    if (block === 'paused') throw refused('source_paused', 'This source is paused. Resume it to load again.');
    const queued = await deps.queue.enqueue({
        appId: app.id, orgId: app.organizationId ?? null, tableId: str((source.load as Obj).target), kind: 'load', lane: 'write', sourceId, trigger: 'manual',
    });
    if (!queued.existing) await deps.audit('studio_wh_load_queued', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { sourceId, jobId: queued.jobId, trigger: 'manual' });
    return queued;
}

/** The owner confirms sources (all load sources when `sourceIds` is absent): they may load, and run as the owner. */
export async function confirmSources(app: WhApp, sourceIds: readonly string[] | undefined, deps: ServiceDeps = realServiceDeps()): Promise<{ confirmed: string[] }> {
    const model = await deps.getModel(app);
    const known = loadSources(model).map((c) => str(c.id));
    const ids = sourceIds ? sourceIds.filter((id) => known.includes(id)) : known;
    if (sourceIds && ids.length !== sourceIds.length) throw new HttpError(404, 'source_not_found', 'This app has no source with one of those ids.', { problem: refusalProblem('source_not_found') });
    // A database source is confirmed with the host its model names (written by the save from the saved connection).
    const hosts = Object.fromEntries(loadSources(model).filter((c) => c.kind === 'database' && ids.includes(str(c.id)))
        .map((c) => [str(c.id), isObject(c.database) && typeof c.database.server === 'string' && c.database.server ? c.database.server : null]));
    await deps.states.confirm(app.id, app.userId, ids, hosts);
    await deps.states.syncSchedules(app.id, model);
    if (ids.length) await deps.audit('studio_wh_source_confirmed', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, app.userId, { sourceIds: ids });
    return { confirmed: ids };
}

/**
 * The owner pauses a source (its waiting runs are cancelled) or resumes it; both are audited. A
 * resume keeps who confirmed the source: a source that still waits for a confirmation keeps
 * waiting for it, and its schedule's clock follows the model again.
 */
export async function pauseSource(app: WhApp, sourceId: string, paused: boolean, deps: ServiceDeps = realServiceDeps()): Promise<{ paused: boolean; cancelled: number }> {
    const { model } = await sourceOf(app, sourceId, deps);
    await deps.states.setPaused(app.id, [sourceId], paused, paused ? 'owner' : null);
    const cancelled = paused ? await deps.queue.cancelQueued(app.id, sourceId) : 0;
    const target = { type: 'studio_app' as const, id: app.id, orgId: app.organizationId ?? null };
    if (paused) await deps.audit('studio_wh_source_paused', target, app.userId, { sourceIds: [sourceId], reason: 'owner' });
    else {
        await deps.states.syncSchedules(app.id, model);
        await deps.audit('studio_wh_source_resumed', target, app.userId, { sourceIds: [sourceId] });
    }
    return { paused, cancelled };
}

/**
 * Erase rows of a raw table by their source keys, or every row whose subject fields hold
 * `subject`, from every registered copy, and suppress the keys so no later load brings them back.
 * The model tables that read it are queued for a refresh (refreshRun.mts queueAfterErase).
 */
export async function eraseFromTable(app: WhApp, tableId: string, input: { keys?: readonly string[]; subject?: string }, userId: string, deps: ServiceDeps = realServiceDeps()): Promise<{ keys: number; rows: number; rejects: number }> {
    const model = await deps.getModel(app);
    const table = tablesOf(model).find((t) => t.id === tableId && isRawTable(t));
    if (!model || !table) throw new HttpError(404, 'table_not_found', 'This app has no raw table with that id.');
    // Every column the register shows as personal: marked, or recognised by its name (personalKeys.mts).
    const subjectFields = searchFieldsOf(table);
    // A removed subject column still holds a person's values in its restore point: those count.
    const points = input.keys || !deps.subjectPoints ? [] : await deps.subjectPoints(app, str(table.id));
    if (input.subject !== undefined && !subjectFields.length && !points.some((p) => p.fieldIds.length)) {
        throw new HttpError(400, 'no_subject_fields', 'This table names no subject fields, so a person cannot be found in it. Erase by key, or set subjectFields on the table.');
    }
    // The app named: the copies in the core database (the measure cache) erase per app.
    // The model: the model tables that read this raw table lose the erased rows too (modelCopies.mts).
    const ref = { id: str(table.id), key: str(table.key), subjectFields, appId: app.id, model };
    // The copies that register themselves elsewhere (the test data and what the app's tests kept).
    nodeRequire('../goLive/testErase.mts');
    const subject = input.subject !== undefined ? { value: String(input.subject), fields: subjectFields.filter((f): f is string => typeof f === 'string') } : undefined;
    const out = await deps.transaction(app, async (run) => {
        await ensureHiddenTables(run);
        if (!input.keys) {
            // The person: every copy by key (the keyed subject hash and the reject hashes too), and the
            // copies that register themselves (test data, what the app's tests kept) by the value itself.
            const erased = await eraseSubjectIn(run, ref, String(input.subject), points, subject);
            return { keys: erased.keys, rows: erased.rows, rejects: erased.rejects, other: erased.other };
        }
        const erased = await eraseKeysIn(run, ref, input.keys, subject);
        return { keys: new Set(input.keys).size, rows: erased.rows, rejects: erased.rejects, other: erased.other };
    });
    // A person found only in a copy (a model table's row by the value) counts too: that copy changed.
    if (out.rows > 0 || out.other > 0) {
        await deps.afterErase(app, model, ref.key, out.rows);
        // The model tables that read it were emptied or pruned: they are filled again without the person, a manual one too.
        await queueAfterErase(app, model, ref.id, deps.queue);
    }
    await deps.audit('studio_wh_erase', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, { tableId, keyCount: out.keys, rows: out.rows, rejects: out.rejects });
    return { keys: out.keys, rows: out.rows, rejects: out.rejects };
}

/** The declaration of an organisation, and whether the warehouse is available there. */
export async function orgDeclaration(orgId: string, deps: Pick<ServiceDeps, 'availability'> = realServiceDeps()): Promise<DeclarationView & { available: boolean; code: string | null }> {
    const avail = await deps.availability(orgId);
    return { ...declarationOf(avail), available: avail.ok, code: avail.ok ? null : avail.code };
}

/** An administrator of the organisation accepts the declaration; written to the audit list. */
export async function acceptOrgDeclaration(orgId: string, userId: string, deps: Pick<ServiceDeps, 'availability' | 'accept' | 'audit'> = realServiceDeps()): Promise<DeclarationView & { available: boolean; code: string | null }> {
    await deps.accept(orgId, userId);
    const avail = await deps.availability(orgId);
    await deps.audit('studio_wh_declaration_accepted', { type: 'organization', id: orgId, orgId }, userId, { statementVersion: DECLARATION_VERSION, tier: avail.tier });
    return { ...declarationOf(avail), available: avail.ok, code: avail.ok ? null : avail.code };
}

/** Restore points as an erase of a person reads them: each with the ids of its fields that named a person. */
export function subjectPointsOf(points: ReadonlyArray<{ id: string; fields: Obj[] }>): SubjectPoint[] {
    const { SUBJECT_KEY } = nodeRequire('../goLive/restorePlans.mts') as typeof import('../goLive/restorePlans.mts');
    return points.map((p) => ({ pointId: p.id, fieldIds: p.fields.filter((f) => f[SUBJECT_KEY] === true && typeof f.id === 'string').map((f) => String(f.id)) }));
}

export function realServiceDeps(): ServiceDeps {
    const dataStore = () => nodeRequire('../../stores/studioAppDataStore') as {
        getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null>;
        getRowCounts: (a: string, o: string) => Promise<Record<string, number>>;
    };
    return {
        getModel: async (app) => (await dataStore().getDataModel(app.id, app.userId))?.model ?? null,
        availability: (orgId) => warehouseAvailability(orgId),
        appEngine: async (appId) => ((await (nodeRequire('../../core/dataEngine/studioPgMigrationIo.mts') as { readEngineState: (id: string) => Promise<{ engine?: string } | null> }).readEngineState(appId))?.engine ?? null),
        serverEngine: () => (nodeRequire('../../utils/engineFlag') as { getDialect(): string }).getDialect(),
        queue: (nodeRequire('../../stores/studioAppData/dataJobQueue.mts') as typeof import('../../stores/studioAppData/dataJobQueue.mts')).dataJobQueue(),
        states: (nodeRequire('./sourceState.mts') as typeof import('./sourceState.mts')).sourceStates(),
        rowCounts: (app) => dataStore().getRowCounts(app.id, app.userId),
        transaction: (app, fn) => (nodeRequire('../../stores/studioAppDbStore') as { transaction: <T>(o: string, a: string, opts: { kind: string }, f: (run: TxRun) => Promise<T>) => Promise<T> }).transaction(app.userId, app.id, { kind: 'load' }, fn),
        afterErase: async (app, model, tableKey, removed) => {
            const { realGuardDeps } = nodeRequire('./bulkWriteGuard.mts') as typeof import('./bulkWriteGuard.mts');
            const guard = realGuardDeps(model);
            await guard.bumpCount(app, tableKey, -removed);
            await guard.bumpVersion(app, tableKey);
            // The model tables that read it lost rows too: what was read of them is no longer current.
            const raw = tablesOf(model).find((t) => t.key === tableKey);
            const { readersOf } = nodeRequire('./modelCopies.mts') as typeof import('./modelCopies.mts');
            for (const r of raw ? readersOf(model, str(raw.id)) : []) await guard.bumpVersion(app, str(r.table.key));
        },
        audit: auditWarehouse,
        accept: acceptDeclaration,
        live: (app) => liveSideOf(app.id),
        waitingAges: (app, sourceIds) => (nodeRequire('./inbox.mts') as typeof import('./inbox.mts')).waitingAges(app, sourceIds),
        inboxPaths: async (appId) => {
            const { run } = nodeRequire('../../db') as { run: (sql: string, params?: unknown[]) => Promise<{ rows: Obj[] }> };
            await (nodeRequire('../../stores/studioAppData/schema') as { initDB: () => Promise<unknown> }).initDB();
            const { INBOX_PATH } = nodeRequire('./inbox.mts') as typeof import('./inbox.mts');
            const { rows } = await run('SELECT source_id, inbox_id FROM studio_app_wh_inbox WHERE app_id = $1', [appId]);
            return new Map(rows.map((r) => [String(r.source_id), `${INBOX_PATH}/${String(r.inbox_id)}`]));
        },
        subjectPoints: async (app, tableId) => {
            const points = nodeRequire('../../stores/studioAppData/restorePointStore.mts') as typeof import('../../stores/studioAppData/restorePointStore.mts');
            return subjectPointsOf(await points.listOpenPoints(points.coreDb(), app.id, tableId));
        },
    };
}
