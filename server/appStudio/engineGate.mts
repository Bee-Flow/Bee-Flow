/**
 * The gate in front of App Studio features that need the app's data on Postgres: tables loaded in
 * bulk, model tables, measures. An app whose data is still on SQLite (an app whose move at start
 * failed, or any app of a server that runs `STUDIO_APP_ENGINE=sqlite`) is refused with one code,
 * `engine_pg_required`, and a sentence that says how to move it. The editor shows the refusal as a
 * notice with a button that moves the data (EnginePgRequiredNotice.tsx): saving the data model
 * moves it (routes/studio/appDataMove.mts, save and move).
 *
 * A route or tool calls `assertPgEngine` before it starts; the decision itself is the pure
 * `pgEngineRefusal`, so a caller that already knows the engines can ask without a read.
 */

import { createRequire } from 'node:module';

import { readEngineState } from '../core/dataEngine/studioPgMigrationIo.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../core/http/errors') as {
    HttpError: new (status: number, code: string, message: string, details?: unknown) => Error;
};

export const ENGINE_PG_REQUIRED = 'engine_pg_required';

/** What the refusal carries for the editor: where the data is, and whether saving the data model moves it. */
export interface EnginePgRequiredDetails {
    engine: string;
    /** True on a server that runs Postgres: the button moves the data. False: the operator has to switch the server first. */
    moveOnSave: boolean;
}

export interface PgEngineRefusal {
    status: 409;
    code: typeof ENGINE_PG_REQUIRED;
    message: string;
    details: EnginePgRequiredDetails;
}

const MOVE_SENTENCE = 'This needs the data of the app on the new database. Move the data first: save the data model to move it.';
const SERVER_SENTENCE = 'This needs the data of the app on the new database, and this server keeps app data in SQLite. Ask the administrator to switch the server to Postgres.';

/**
 * The refusal for an app whose data is on `appEngine` while this server runs `serverEngine`, or
 * null when the data is on Postgres.
 */
export function pgEngineRefusal(appEngine: string | null | undefined, serverEngine: string): PgEngineRefusal | null {
    if (appEngine === 'pg') return null;
    const moveOnSave = serverEngine === 'pg';
    return {
        status: 409,
        code: ENGINE_PG_REQUIRED,
        message: moveOnSave ? MOVE_SENTENCE : SERVER_SENTENCE,
        details: { engine: appEngine || 'sqlite', moveOnSave },
    };
}

export interface EngineGateDeps {
    /** The engine the app's data is on ('pg' or 'sqlite'), null for an unknown app. */
    appEngine(appId: string): Promise<string | null>;
    /** The engine this server runs. */
    serverEngine(): string;
}

function realDeps(): EngineGateDeps {
    return {
        appEngine: async (appId) => (await readEngineState(appId))?.engine ?? null,
        serverEngine: () => (nodeRequire('../utils/engineFlag') as { getDialect(): string }).getDialect(),
    };
}

/** The refusal for the app `appId` as it is stored now, or null when its data is on Postgres. */
export async function pgEngineRefusalOf(appId: string, deps: EngineGateDeps = realDeps()): Promise<PgEngineRefusal | null> {
    return pgEngineRefusal(await deps.appEngine(appId), deps.serverEngine());
}

/** Throw the `engine_pg_required` HttpError (409) unless the app's data is on Postgres. */
export async function assertPgEngine(app: { id: string }, deps: EngineGateDeps = realDeps()): Promise<void> {
    const refusal = await pgEngineRefusalOf(app.id, deps);
    if (refusal) throw new HttpError(refusal.status, refusal.code, refusal.message, refusal.details);
}
