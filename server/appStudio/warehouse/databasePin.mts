/**
 * THE HOST OF A DATABASE SOURCE, written by the server. Every save of a data model (the store's
 * save, stores/studioAppData/dataModel.js, in its transaction) writes into each database source the
 * host its saved connection points at now: a PostgreSQL source the host of the owner's named
 * connection, a Firebird source the host of the owner's Firebird connection. A `server` a client
 * sent is replaced; a source whose connection is not there keeps none.
 *
 * So the host is in the model the owner confirms (the Sources tab and the confirmation name it,
 * sourceOrigin.mts), a save that finds the connection moved changes the source and takes its
 * confirmation away (sourceState.mts connectionOf), the confirmation keeps the host it was given,
 * and a load stops with `connection_moved` when the connection now points elsewhere
 * (databaseSource.mts).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export interface PinDeps {
    /** The host of the owner's saved PostgreSQL connection, or null. */
    postgresHost(ownerId: string, connectionId: string): Promise<string | null>;
    /** The host of the owner's Firebird connection, or null. */
    firebirdHost(ownerId: string, connectionId?: string): Promise<string | null>;
}

let override: PinDeps | null = null;

/** Test seam: the lookups the save's pin uses (null = the real ones). */
export function _setPinDepsForTests(deps: PinDeps | null): void {
    override = deps;
}

export function realPinDeps(): PinDeps {
    if (override) return override;
    return {
        postgresHost: async (ownerId, connectionId) => (await (nodeRequire('./databaseConnections.mts') as typeof import('./databaseConnections.mts')).postgresCredsOf(ownerId, connectionId))?.host ?? null,
        firebirdHost: async (ownerId, connectionId) => (await (nodeRequire('./databaseConnections.mts') as typeof import('./databaseConnections.mts')).firebirdCredsOf(ownerId, connectionId))?.host ?? null,
    };
}

/** Two hosts are the same when they read the same, whatever the capitals or a final dot. */
export function sameHost(a: unknown, b: unknown): boolean {
    const norm = (h: unknown): string => (typeof h === 'string' ? h.trim().toLowerCase().replace(/\.$/, '') : '');
    return norm(a) !== '' && norm(a) === norm(b);
}

/** The host the saved connection of a database block points at now, or null. */
async function hostOf(d: Obj, ownerId: string, deps: PinDeps): Promise<string | null> {
    if (d.engine === 'firebird') return deps.firebirdHost(ownerId, typeof d.connection === 'string' ? d.connection : undefined);
    return typeof d.connection === 'string' && d.connection ? deps.postgresHost(ownerId, d.connection) : null;
}

/** The model with the host of every database source written from the owner's saved connection. The same model when it has none. */
export async function pinDatabaseHosts(ownerId: string, model: Obj, deps: PinDeps = realPinDeps()): Promise<Obj> {
    const connectors = Array.isArray(model.connectors) ? model.connectors : [];
    if (!connectors.some((c) => isObject(c) && c.kind === 'database' && isObject(c.database))) return model;
    const pinned = await Promise.all(connectors.map(async (c) => {
        if (!isObject(c) || c.kind !== 'database' || !isObject(c.database)) return c;
        const { server: _sent, ...database } = c.database;
        const host = await hostOf(database, ownerId, deps).catch(() => null);
        return { ...c, database: host ? { ...database, server: host } : database };
    }));
    return { ...model, connectors: pinned };
}
