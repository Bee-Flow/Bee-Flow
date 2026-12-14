/**
 * What the owner's database routes do (routes/studioWarehouse.mts), apart from the HTTP: the saved
 * database connections of the owner, testing and saving a connection, browsing a database for the
 * tables and views a source can read, and making the inbox of a push source. Every call is the
 * owner's own (the route's 404 for anyone else), is refused like the rest of the warehouse while it
 * is off for the organisation, and never answers a secret: a connection comes back as its id, its
 * label, its engine and the names of its server and database.
 */

import { createRequire } from 'node:module';

import { auditWarehouse } from './audit.mts';
import { realDatabaseDeps } from './databaseSource.mts';
import { browseDatabase, createDatabaseConnection, testConnection, listDatabaseConnections, type BrowseInput, type ConnectionView, type Relation, type BrowseColumn } from './databaseConnections.mts';
import { DatabaseReadError } from '../../core/sourceDatabases/postgresSourceClient.mts';
import { issueInbox } from './inbox.mts';
import { refusalProblem, runProblem } from './runProblem.mts';
import { warehouseAvailability } from './warehouseSwitch.mts';
import type { WhApp } from './warehouseService.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;

export interface DatabaseApiDeps {
    availability: typeof warehouseAvailability;
    list: typeof listDatabaseConnections;
    create: typeof createDatabaseConnection;
    test: (input: Obj) => ReturnType<typeof testConnection>;
    browse: (owner: string, input: BrowseInput) => ReturnType<typeof browseDatabase>;
    audit: typeof auditWarehouse;
    issue: typeof issueInbox;
}

export const realDatabaseApiDeps = (): DatabaseApiDeps => ({
    availability: warehouseAvailability, list: listDatabaseConnections, create: createDatabaseConnection,
    test: (input) => testConnection(input, realDatabaseDeps()),
    browse: (owner, input) => browseDatabase(owner, input, realDatabaseDeps()), audit: auditWarehouse, issue: issueInbox,
});

async function gate(app: WhApp, deps: DatabaseApiDeps): Promise<void> {
    const avail = await deps.availability(app.organizationId ?? null);
    if (avail.ok) return;
    const problem = refusalProblem(avail.code);
    throw new HttpError(409, avail.code, avail.message, problem ? { problem } : undefined);
}

export async function databaseConnections(app: WhApp, deps: DatabaseApiDeps = realDatabaseApiDeps()): Promise<{ connections: ConnectionView[] }> {
    await gate(app, deps);
    return { connections: await deps.list(app.userId) };
}

/** A check uses the read policy but persists no account and exposes no catalogue names. */
export async function checkDatabaseConnection(app: WhApp, input: Obj, deps: DatabaseApiDeps = realDatabaseApiDeps()): Promise<{ relations: number; limited: boolean }> {
    await gate(app, deps);
    const out = await readDatabase(() => deps.test(input));
    if ('error' in out) throw new HttpError(422, 'connection_invalid', out.error);
    return out;
}

/** Save a connection of the owner. A refused value is a 422 with a sentence; the password is never echoed. */
export async function saveDatabaseConnection(app: WhApp, input: Obj, deps: DatabaseApiDeps = realDatabaseApiDeps()): Promise<ConnectionView> {
    await gate(app, deps);
    const out = await deps.create({ userId: app.userId, orgId: app.organizationId ?? null }, input);
    if ('error' in out) throw new HttpError(422, 'connection_invalid', out.error);
    await deps.audit('studio_wh_connection_saved', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, app.userId, { connectionId: out.id, engine: out.engine });
    return out;
}

/** The tables and views a connection can read, or the columns of one. A refusal is a 422 with the sentence of ours and what went wrong. */
export async function browseSource(app: WhApp, input: BrowseInput, deps: DatabaseApiDeps = realDatabaseApiDeps()): Promise<{ relations: Relation[] } | { columns: BrowseColumn[] }> {
    await gate(app, deps);
    return readDatabase(() => deps.browse(app.userId, input));
}

async function readDatabase<T>(read: () => Promise<T>): Promise<T> {
    try {
        return await read();
    } catch (e) {
        if (!(e instanceof DatabaseReadError)) throw e;
        const problem = runProblem(e.code, e.message);
        throw new HttpError(422, 'source_read_failed', e.message, problem ? { problem } : undefined);
    }
}

/** The owner makes the inbox of a push source, or a new secret for it: the address and the secret, shown this once. */
export async function makeInbox(app: WhApp, sourceId: string, deps: DatabaseApiDeps = realDatabaseApiDeps()): Promise<{ path: string; secret: string }> {
    await gate(app, deps);
    const out = await deps.issue({ id: app.id, userId: app.userId, organizationId: app.organizationId ?? null }, sourceId);
    if ('problem' in out) throw new HttpError(404, 'source_not_found', 'This app has no push source with that id.', { problem: refusalProblem('source_not_found') });
    return out;
}
