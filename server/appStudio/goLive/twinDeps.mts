/**
 * What the test twin (./twin.mts) runs on in the server: the test data and twin store on the
 * core database, the app's engine for the twin's schema, the data model saver without history,
 * definition rewrite or restore points (a twin's model is the app's, made again when it changes),
 * the app store's delete for dropping a twin, and the query compiler for its rows.
 */

import { createRequire } from 'node:module';
import { makeTestFixtureStore } from '../../stores/studioApp/testFixtures.mts';
import type { TestFixtureStore } from '../../stores/studioApp/testFixtures.mts';
import type { TxRun } from '../warehouse/erase.mts';
import type { Obj } from './fixtures.mts';
import type { TwinDeps } from './twin.mts';
import type { Compile } from './twinRows.mts';

const nodeRequire = createRequire(import.meta.url);

let storeSingleton: TestFixtureStore | null = null;

/** The test data and twin store on the server's database. */
export function fixtureStore(): TestFixtureStore {
    if (!storeSingleton) {
        storeSingleton = makeTestFixtureStore(
            { query: (sql, params) => (nodeRequire('../../db') as { run: (s: string, p?: unknown[]) => Promise<{ rows: Obj[]; rowCount?: number | null }> }).run(sql, params) },
            {
                ready: () => (nodeRequire('../../stores/studioAppStore') as { ready: Promise<unknown> }).ready,
                transaction: (fn) => (nodeRequire('../../db') as { withTransaction: <T>(f: (c: { query: (s: string, p?: unknown[]) => Promise<{ rows: Obj[]; rowCount?: number | null }> }) => Promise<T>) => Promise<T> }).withTransaction((client) => fn({ query: (sql, params) => client.query(sql, params) })),
            },
        );
    }
    return storeSingleton;
}

type DbStore = { transaction: <T>(o: string, a: string, opts: Obj, f: (run: TxRun) => Promise<T>) => Promise<T> };

/** The twin's data model is saved without history, without a definition rewrite and without restore points. */
function twinModelSaver(): TwinDeps['saveModel'] {
    nodeRequire('../../stores/studioAppDataStore');
    const dataModel = nodeRequire('../../stores/studioAppData/dataModel') as { makeDataModelSaver: (io: Obj) => { saveDataModel: (a: string, o: string, m: Obj, opts: Obj) => Promise<{ ok: boolean; errors?: unknown[] }> } };
    const db = nodeRequire('../../db') as { getClient: () => Promise<unknown> };
    const dbStore = () => nodeRequire('../../stores/studioAppDbStore') as { applyMigration: (...a: unknown[]) => Promise<unknown>; withAppDataTransaction?: (fn: unknown, core: unknown) => Promise<unknown>; forgetTimeZone?: (id: string) => void };
    const rows = nodeRequire('../../stores/studioAppData/rowCounts') as { recountRows: (...a: unknown[]) => Promise<unknown> };
    const { saveDataModel } = dataModel.makeDataModelSaver({
        twin: true,
        getClient: () => db.getClient(),
        ready: () => (nodeRequire('../../stores/studioAppDataStore') as { ready: Promise<unknown> }).ready,
        applyMigration: (...a: unknown[]) => dbStore().applyMigration(...a),
        withAppData: (fn: (c: unknown) => Promise<unknown>, core: unknown) => (dbStore().withAppDataTransaction ? dbStore().withAppDataTransaction?.(fn, core) : fn(null)),
        isPg: () => true,
        recountRows: (...a: unknown[]) => rows.recountRows(...a),
        forgetTimeZone: (id: string) => dbStore().forgetTimeZone?.(id),
        guardMigration: async () => null,
    });
    return (twinId, ownerId, model) => saveDataModel(twinId, ownerId, model, { goLive: false });
}

export function defaultTwinDeps(): TwinDeps {
    return {
        store: fixtureStore,
        dialect: () => (nodeRequire('../../utils/engineFlag') as { getDialect: () => string }).getDialect(),
        transaction: (ownerId, appId, fn) => (nodeRequire('../../stores/studioAppDbStore') as DbStore).transaction(ownerId, appId, { kind: 'write' }, fn),
        saveModel: (twinId, ownerId, model) => twinModelSaver()(twinId, ownerId, model),
        validate: (model) => ((nodeRequire('../dataModel') as { validateDataModel: (m: Obj) => { errors: string[] } }).validateDataModel(model).errors ?? []),
        dropApp: async (twinId, ownerId) => { await (nodeRequire('../../stores/studioAppStore') as { deleteStudioApp: (id: string, owner: string) => Promise<unknown> }).deleteStudioApp(twinId, ownerId); },
        compileInsert: (table, values, opts) => (nodeRequire('../queryCompiler') as { compileInsert: Compile }).compileInsert(table, values, opts),
        log: nodeRequire('../../telemetry/log') as { warn: (msg: string) => void },
    };
}

/** One hash over the app's test data (the fingerprint of the check before publication); null without any. */
export async function testDataHashOfApp(appId: string): Promise<string | null> {
    const { testDataHashOf } = nodeRequire('./fixtures.mts') as typeof import('./fixtures.mts');
    return testDataHashOf(await fixtureStore().listFixtures(appId));
}
