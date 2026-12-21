/**
 * The test twin of an app: a second app row (studio_apps.twin_of = the app, owner
 * 'twin:<appId>', the app's organisation, never published, no armed trigger, in no project) with
 * a schema of its own, built from the app's data model by the ordinary migration. The tests of the
 * app write, read and fire triggers there; the app itself and the world outside are never touched.
 *
 *   - Invisible by construction: lists narrow by owner, organisation plus publication, or id, and
 *     nobody owns a twin; every other read of studio_apps says twin_of IS NULL or why it need not
 *     (stores/studioApp/twinVisibility.test.js).
 *   - Its data model is the app's, without connectors (nothing syncs or loads into a twin) and with
 *     linked tables as tables of its own (a write never lands in a shared Studio table). Migrated
 *     again when that model changes (its hash), and the twin made anew when the migration refuses.
 *   - Its rows are the app's test data (./fixtures.mts) with relative dates resolved on the day of
 *     the database, and its members the personas with a role (./personas.mts). Then every table is
 *     copied to its seed copy (./seedCopies.mts); after a test that wrote, or was given rows of its
 *     own, every table is put back in one transaction.
 *   - One test run at a time per app: a run holds the twin (studio_app_twins.busy_until) for its
 *     round. A twin nobody tested with for STUDIO_APP_TWIN_IDLE_DAYS (30, 0 = kept) goes, schema
 *     and all (`dropIdleTwins`, from the go-live job's sweep); it is made again on the next run.
 *   - Its schema counts in the organisation's storage (the quota reads every app of the org).
 *   - Postgres only. On the SQLite engine, or for a data model the twin cannot hold, a test records
 *     what it would write, as before (`unavailable`, with the sentence why).
 *
 * Nothing here acts as the owner: the run's viewer is the twin's own owner (role owner, in the
 * twin only), a persona, or the anonymous visitor; the owner's mailbox, connections and AI budget
 * are never reached (the steps that would reach them are captured or mocked, ../appTests/).
 */

import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { emptyDataTables, makeSeedCopies, restoreFromSeed } from './seedCopies.mts';
import { TestDataError, dbClock, insertRows, keysOf, wantedRows } from './twinRows.mts';
import type { Compile, KeyMap } from './twinRows.mts';
import type { TxRun } from '../warehouse/erase.mts';
import { DEFAULT_SET, checkRows, findTable, isObject, seedHashOf, testDataOf } from './fixtures.mts';
import type { Clock, Obj, Row, TestData } from './fixtures.mts';
import { checkPersonas, installPersonas, personaViewer } from './personas.mts';
import type { Persona, Viewer } from './personas.mts';
import { settingsOf } from '../../stores/lib/businessRules/schema.mts';
import { runInTwin } from '../triggers/wouldFire.mts';
import type { Hook, TwinRun } from '../triggers/wouldFire.mts';
import { twinOwnerOf } from '../../stores/studioApp/testFixtures.mts';
import type { TestFixtureStore, TwinRow } from '../../stores/studioApp/testFixtures.mts';
import { defaultTwinDeps, fixtureStore } from './twinDeps.mts';
import { HOLD_MS, takeHold } from './twinHold.mts';
import type { Hold } from './twinHold.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { canonicalJson } = nodeRequire('../../utils/stableJson') as { canonicalJson: (v: unknown) => string };

/** STUDIO_APP_TWIN_IDLE_DAYS: a twin unused this long goes (default 30, 0 = kept). */
export function twinIdleDays(): number {
    return envInt('STUDIO_APP_TWIN_IDLE_DAYS', 30, { min: 0 });
}

const MAX_READ_ROWS = 200;

export type RunApp = { id: string; userId: string; organizationId: string | null; name: string; definition: Obj; definitionVersion?: number | null };
export type SourceApp = { id: string; userId: string; organizationId?: string | null; name?: string | null; definitionVersion?: number | null };
export type Unavailable = { code: 'engine' | 'model' | 'busy' | 'test_data'; error: string; key: string; values?: Record<string, string | number> };

type Members = Parameters<typeof installPersonas>[2];

export type TwinDeps = {
    store: () => TestFixtureStore;
    /** The engine this server runs: 'pg' or 'sqlite'. */
    dialect: () => string;
    transaction: <T>(ownerId: string, appId: string, fn: (run: TxRun) => Promise<T>) => Promise<T>;
    saveModel: (twinId: string, ownerId: string, model: Obj) => Promise<{ ok: boolean; errors?: unknown[]; code?: string }>;
    validate: (model: Obj) => string[];
    dropApp: (twinId: string, ownerId: string) => Promise<void>;
    compileInsert: Compile;
    members?: Members;
    resolveRole?: Parameters<typeof personaViewer>[3];
    /** The day and the moment on the database (the app's zone); a test moves the clock. */
    clock?: (run: TxRun) => Promise<Clock>;
    /** How long a claim on the twin lasts unrenewed (./twinHold.mts HOLD_MS); a test shortens it. */
    holdMs?: number;
    log: { warn: (msg: string) => void };
};

// ── The twin's data model ───────────────────────────────────────────────────

/**
 * The app's data model as the twin holds it: no connectors (nothing loads or syncs into a twin),
 * and every linked table a table of its own, a relation to a table the model does not hold turned
 * into a plain text field. Pure.
 */
export function twinModelOf(model: unknown): Obj {
    const m = structuredClone(isObject(model) ? model : {}) as Obj;
    if (Array.isArray(m.connectors)) m.connectors = [];
    // The test copy enforces the same active revision. Its schema has no
    // draft rules, author identification or builder fixtures.
    const rules = settingsOf(m);
    if (rules) m.businessRules = {
        activeVersion: rules.activeVersion,
        active: rules.active.map(({ examples: _tests, ...rule }) => rule),
    };
    const tables = (Array.isArray(m.tables) ? m.tables : []).filter(isObject);
    const ids = new Set(tables.map((t) => String(t.id ?? '')));
    m.tables = tables.map((t) => {
        const { source: _linked, ...rest } = t;
        const fields = (Array.isArray(rest.fields) ? rest.fields : []).filter(isObject).map((f) => {
            const rel = isObject(f.relation) ? f.relation : null;
            if (f.type !== 'relation' || !rel || ids.has(String(rel.table ?? ''))) return f;
            const { relation: _gone, ...plain } = f;
            return { ...plain, type: 'text' };
        });
        return { ...rest, fields };
    });
    return m;
}

export const modelHashOf = (model: Obj): string => createHash('sha256').update(canonicalJson(model)).digest('hex').slice(0, 32);

/** The draft's record triggers by table id, as the outbox reads armed ones (../triggers/wouldFire.mts). */
export function draftRecordHooks(def: unknown): Map<string, Hook[]> {
    const sync = nodeRequire('../triggers/triggerSync.mts') as typeof import('../triggers/triggerSync.mts');
    const limits = (nodeRequire('../triggers/triggerLimits.mts') as typeof import('../triggers/triggerLimits.mts')).triggerLimits();
    const out = new Map<string, Hook[]>();
    for (const t of sync.armedTriggersOf(def, Date.now(), limits)) {
        if (t.kind !== 'record') continue;
        const cfg = t.config as Obj;
        const tableId = typeof cfg.tableId === 'string' ? cfg.tableId : '';
        if (!tableId) continue;
        const list = out.get(tableId) ?? [];
        list.push({ triggerId: t.triggerId, on: Array.isArray(cfg.on) ? cfg.on.filter((e): e is string => typeof e === 'string') : [], allowPublicWrites: cfg.allowPublicWrites === true });
        out.set(tableId, list);
    }
    return out;
}

// ── Making the twin ─────────────────────────────────────────────────────────

const unavailable = (code: Unavailable['code'], error: string, key: string, values?: Record<string, string | number>): { unavailable: Unavailable } => ({ unavailable: { code, error, key: `studio_tests.${key}`, ...(values ? { values } : {}) } });

/**
 * The twin's app row and data model as the app's draft now has them, under the round's hold. Null
 * when the model will not migrate; 'busy' when the twin made anew was claimed by another round.
 */
async function migrated(app: SourceApp, def: Obj, model: Obj, deps: TwinDeps, hold: Hold): Promise<TwinRow | null | 'busy'> {
    const store = deps.store();
    const hash = modelHashOf(model);
    const ownerId = twinOwnerOf(app.id);
    for (let attempt = 0; attempt < 2; attempt += 1) {
        let row = await store.twinOf(app.id);
        if (!row) {
            row = await store.createTwin(app.id, randomUUID(), def);
            // Made anew: the hold is taken on the new row before its data model is built.
            if (!(await hold.reclaim())) return 'busy';
        }
        await store.setTwinDefinition(app.id, row.twinId, def);
        if (row.modelHash === hash) return row;
        const saved = await deps.saveModel(row.twinId, ownerId, model).catch((e: unknown) => ({ ok: false, errors: [(e as Error)?.message] }));
        if (saved.ok) {
            await store.markTwin(app.id, { modelHash: hash, seedHash: null });
            return { ...row, modelHash: hash, seedHash: null };
        }
        // The migration refused (a change of type it cannot make on old rows): the twin is made anew.
        deps.log.warn(`[twin] app=${app.id} the test copy is made anew: its model did not migrate`);
        await dropTwin(app.id, deps);
    }
    return null;
}

/** The twin's rows and members made again from the test data, and its seed copies. */
async function seed(row: TwinRow, twin: TwinState, data: TestData, deps: TwinDeps): Promise<void> {
    const store = deps.store();
    await store.setDirty(twin.appId, true);
    await deps.transaction(twin.ownerId, twin.twinId, async (run) => {
        await emptyDataTables(run);
        await insertRows(run, { twin, rowsByTable: data.tables, keys: twin.keys, clock: twin.clock, prefix: 'tst', compile: deps.compileInsert });
        await makeSeedCopies(run);
    });
    await installPersonas({ id: twin.twinId, userId: twin.ownerId, organizationId: twin.organizationId }, twin.personas, deps.members);
    await store.markTwin(twin.appId, { seedHash: twin.seedHash });
    await store.setDirty(twin.appId, false);
    void row;
}

export type TwinState = {
    appId: string; twinId: string; ownerId: string; organizationId: string | null;
    app: RunApp; model: Obj; personas: Persona[]; clock: Clock; keys: KeyMap; seedHash: string;
    hooks: Map<string, Hook[]>;
};

/**
 * The twin of `app` ready for a round of tests: migrated to the draft's model, seeded with the test
 * data of the default set, held by this round. `unavailable` says why there is none (the engine,
 * a model the twin cannot hold, another round holding it, test data that does not fit).
 */
export async function openTwin(app: SourceApp, def: Obj, model: unknown, deps: TwinDeps = defaultTwinDeps()): Promise<{ session: TwinSession } | { unavailable: Unavailable }> {
    if (deps.dialect() !== 'pg') return unavailable('engine', 'On this server the tests of an app run on the app itself and record what they would write: a test copy needs the Postgres engine.', 'twin_engine');
    const store = deps.store();
    // A Postgres server can still hold an app on SQLite (not moved yet): its copy would be on SQLite too.
    const appEngine = await store.engineOf(app.id);
    if (appEngine && appEngine !== 'pg') return unavailable('engine', 'This app\'s data is still on SQLite, so its tests run on the app itself and record what they would write. A test copy needs the app on Postgres: ask the administrator to move it.', 'twin_app_engine');
    const twinModel = twinModelOf(model);
    const errors = deps.validate(twinModel);
    if (errors.length) return unavailable('model', `The test copy of this app cannot hold its data model: ${String(errors[0]).slice(0, 200)}`, 'twin_model', { reason: String(errors[0]).slice(0, 200) });
    // The twin's row first (it holds no schema yet), then the hold, then its data model: two first
    // runs never build one twin at once, and a run never seeds under another.
    if (!(await store.twinOf(app.id))) await store.createTwin(app.id, randomUUID(), def);
    else await store.syncTwinOrg(app.id);
    const hold = await takeHold(store, app.id, deps.holdMs ?? HOLD_MS);
    if (!hold) return busy();
    try {
        const row = await migrated(app, def, twinModel, deps, hold);
        if (row === 'busy') { await hold.release(); return busy(); }
        if (!row) { await hold.release(); return unavailable('model', 'The test copy of this app could not take its data model.', 'twin_model_migrate'); }
        return { session: await sessionOf(app, def, twinModel, row, { deps, hold }) };
    } catch (e) {
        await hold.release();
        if (e instanceof TestDataError) return unavailable('test_data', e.message, e.key.replace(/^studio_tests\./, ''), e.values);
        throw e;
    }
}

const busy = (): { unavailable: Unavailable } => unavailable('busy', 'Another run of this app\'s tests uses its test copy now. Run again in a moment.', 'twin_busy');

async function sessionOf(app: SourceApp, def: Obj, model: Obj, row: TwinRow, held: { deps: TwinDeps; hold: Hold }): Promise<TwinSession> {
    const { deps, hold } = held;
    const store = deps.store();
    const data = testDataOf(await store.listFixtures(app.id, DEFAULT_SET));
    const checked = checkPersonas(data.personas, def, model);
    const personas = 'personas' in checked ? checked.personas : [];
    const ownerId = twinOwnerOf(app.id);
    const clock = await deps.transaction(ownerId, row.twinId, (run) => (deps.clock ?? dbClock)(run));
    const twinApp = await store.twinApp(app.id, row.twinId);
    const state: TwinState = {
        appId: app.id, twinId: row.twinId, ownerId, organizationId: twinApp?.organizationId ?? app.organizationId ?? null,
        app: { id: row.twinId, userId: ownerId, organizationId: twinApp?.organizationId ?? app.organizationId ?? null, name: String(app.name ?? ''), definition: def, definitionVersion: app.definitionVersion ?? null },
        model, personas, clock, keys: new Map(), seedHash: seedHashOf(data, modelHashOf(model), clock), hooks: draftRecordHooks(def),
    };
    // The keys of the seed rows are known without reading them: their ids are stable.
    insertKeysOnly(state, data);
    if (row.seedHash !== state.seedHash) await seed(row, state, data, deps);
    else if (row.dirty) await restore(state, deps);
    return new TwinSession(state, deps, hold);
}

/** The keys the seed rows carry (their ids are stable), without writing anything. */
function insertKeysOnly(state: TwinState, data: TestData): void {
    keysOf(state.model, wantedRows(state.model, data.tables), state.keys, 'tst');
}

async function restore(state: TwinState, deps: TwinDeps): Promise<void> {
    await deps.transaction(state.ownerId, state.twinId, (run) => restoreFromSeed(run));
    await deps.store().setDirty(state.appId, false);
}

// ── One test in the twin ────────────────────────────────────────────────────

/** Who a test acts as: the twin's own owner (no persona), a persona, or the anonymous visitor. */
export type As = { persona: string } | { public: true } | null;
export type TestScene = {
    app: RunApp; model: Obj; viewer: Viewer; run: TwinRun;
    /** The id of a named row of the test data (or of the test's own rows). */
    ref: (table: string, key: string) => string | null;
    /** A named row as the twin holds it now, or null. */
    row: (table: string, key: string) => Promise<Obj | null>;
};

export class TwinSession {
    readonly state: TwinState;
    private readonly deps: TwinDeps;
    private readonly hold: Hold | null;
    constructor(state: TwinState, deps: TwinDeps, hold: Hold | null = null) {
        this.state = state;
        this.deps = deps;
        this.hold = hold;
    }

    /** The viewer a test acts as; null when its persona is not in the test data. */
    async viewerOf(as: As): Promise<Viewer | null> {
        const { state } = this;
        if (!as) return { id: state.ownerId, role: 'owner', organizationId: state.organizationId };
        if ('public' in as) {
            const pub = nodeRequire('../publicAccess') as { PUBLIC_ROLE_KEY: string; ANON_VIEWER_PREFIX: string };
            return { id: `${pub.ANON_VIEWER_PREFIX}test`, role: pub.PUBLIC_ROLE_KEY, organizationId: state.organizationId };
        }
        const persona = state.personas.find((p) => p.key === as.persona);
        if (!persona) return null;
        return personaViewer({ id: state.twinId, userId: state.ownerId, organizationId: state.organizationId }, persona, state.model, this.deps.resolveRole);
    }

    /**
     * Run one test: its own rows (`given`) put in first, `fn` run as `viewer` with the draft's
     * record triggers, the rows it reads afterwards (`read`), and every table put back when the
     * test wrote or was given rows. `fn` answers whether it wrote.
     */
    async runTest<T>(input: { given?: Record<string, unknown> | null; viewer: Viewer; read?: string[] }, fn: (scene: TestScene) => Promise<{ value: T; wrote: boolean }>): Promise<{ value: T; fired: TwinRun['fired']; rows: Obj }> {
        const { state, deps } = this;
        if (this.hold?.lost()) throw new Error('This run lost its hold on the test copy of the app (it was dropped, or another run took it): run the tests again.');
        const store = deps.store();
        const keys: KeyMap = new Map([...state.keys].map(([t, m]) => [t, new Map(m)]));
        const given = await this.givenRows(input.given ?? null);
        await store.setDirty(state.appId, true);
        let restored = false;
        try {
            if (given) await deps.transaction(state.ownerId, state.twinId, (run) => insertRows(run, { twin: state, rowsByTable: given, keys, clock: state.clock, prefix: 'tsg', compile: deps.compileInsert }));
            const ref = (table: string, key: string): string | null => { const t = findTable(state.model, table); return t ? keys.get(t.key)?.get(key) ?? null : null; };
            const row = async (table: string, key: string): Promise<Obj | null> => {
                const t = findTable(state.model, table);
                const id = ref(table, key);
                if (!t || !id) return null;
                const q = `"${t.key.replace(/"/g, '""')}"`;
                return deps.transaction(state.ownerId, state.twinId, async (r) => (await r(`SELECT * FROM ${q} WHERE id = ?`, [id])).rows[0] ?? null);
            };
            const scene = (run: TwinRun): TestScene => ({ app: state.app, model: state.model, viewer: input.viewer, run, ref, row });
            const started = runInTwin(state.twinId, state.hooks, (run) => fn(scene(run)));
            const out = await started.done;
            const rows = input.read?.length ? await this.readRows(input.read, keys) : {};
            if (!out.wrote && !given) { await store.setDirty(state.appId, false); restored = true; }
            return { value: out.value, fired: started.run.fired, rows };
        } finally {
            if (!restored) await restore(state, deps);
        }
    }

    /** A test's own rows, checked against the twin's model. */
    private async givenRows(raw: Record<string, unknown> | null): Promise<Record<string, Row[]> | null> {
        if (!raw || !Object.keys(raw).length) return null;
        const out: Record<string, Row[]> = {};
        for (const [table, rows] of Object.entries(raw)) {
            const checked = checkRows(this.state.model, table, rows);
            if ('error' in checked) throw new TestDataError(checked.error, checked.key ?? 'studio_tests.err_data_rows', checked.values ?? {});
            out[checked.table.key] = checked.rows;
        }
        return out;
    }

    /**
     * The rows a test reads back, per table it names: { count, items (the first ones), <$key>: row }.
     * Read as the owner of the twin (every row, every column).
     */
    async readRows(refs: string[], keys: KeyMap = this.state.keys): Promise<Obj> {
        const { state, deps } = this;
        const out: Obj = {};
        for (const ref of [...new Set(refs)].slice(0, 20)) {
            const t = findTable(state.model, ref);
            if (!t) continue;
            const q = `"${t.key.replace(/"/g, '""')}"`;
            const rows = await deps.transaction(state.ownerId, state.twinId, async (run) => (await run(`SELECT * FROM ${q} ORDER BY created_at, id LIMIT ${MAX_READ_ROWS}`)).rows);
            const count = await deps.transaction(state.ownerId, state.twinId, async (run) => Number((await run(`SELECT COUNT(*)::int AS n FROM ${q}`)).rows[0]?.n ?? 0));
            const byId = new Map([...(keys.get(t.key) ?? new Map<string, string>())].map(([k, id]) => [id, k]));
            const view: Obj = { count, items: rows.slice(0, 50) };
            for (const r of rows) { const k = byId.get(String(r.id)); if (k) view[k] = r; }
            out[ref] = view;
            out[t.key] = view;
            out[t.id] = view;
        }
        return out;
    }

    /** A read of the twin's schema as its seed holds it (the reach smoke, ./reachSmoke.mts). */
    read<T>(fn: (run: TxRun) => Promise<T>): Promise<T> {
        return this.deps.transaction(this.state.ownerId, this.state.twinId, fn);
    }

    /** Let the next round take the twin. */
    async close(): Promise<void> {
        if (this.hold) await this.hold.release();
        else await this.deps.store().releaseTwin(this.state.appId).catch(() => {});
    }
}

// ── Dropping ────────────────────────────────────────────────────────────────

/** Drop the app's twin, schema and all; it is made again on the next run. */
export async function dropTwin(appId: string, deps: Pick<TwinDeps, 'store' | 'dropApp'> = defaultTwinDeps()): Promise<boolean> {
    const row = await deps.store().twinOf(appId);
    if (!row) return false;
    await deps.dropApp(row.twinId, twinOwnerOf(appId));
    return true;
}

/** Drop the twins nobody tested with for STUDIO_APP_TWIN_IDLE_DAYS; answers how many went. */
export async function dropIdleTwins(deps: Pick<TwinDeps, 'store' | 'dropApp' | 'log'> = defaultTwinDeps(), days = twinIdleDays()): Promise<number> {
    if (!days) return 0;
    let n = 0;
    for (const t of await deps.store().idleTwins(days)) {
        try {
            await deps.dropApp(t.twinId, twinOwnerOf(t.appId));
            n += 1;
        } catch (e) {
            deps.log.warn(`[twin] app=${t.appId} an idle test copy could not be dropped: ${(e as Error)?.message}`);
        }
    }
    return n;
}

// The erase of a person reaches the test data and drops the twin with its seed copies (./fixtures.mts).

export { TestDataError };

export { defaultTwinDeps, fixtureStore };
