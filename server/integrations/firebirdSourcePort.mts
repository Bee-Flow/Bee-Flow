/**
 * Fills the Firebird port of the database sources (core/sourceDatabases/firebirdPort.mts) with this
 * integration: the owner's connection from Settings → Connections, the host rule (firebirdHost.mts,
 * which refuses Bee Flow's own servers and link-local addresses) and the READ ONLY client
 * (firebirdClient.js). Loaded by boot/featureRegistrations.js; the driver loads on first use.
 */

import { createRequire } from 'node:module';
import { DatabaseReadError } from '../core/sourceDatabases/postgresSourceClient.mts';
import { setFirebirdPort, type FirebirdCreds } from '../core/sourceDatabases/firebirdPort.mts';

const nodeRequire = createRequire(import.meta.url);

type Tools = { getFirebirdCredentials(u: string): Promise<Record<string, unknown> | null>; assertValidCredentials(raw: Record<string, unknown>): FirebirdCreds };

setFirebirdPort({
    validate: (raw) => (nodeRequire('./firebirdTools.js') as Tools).assertValidCredentials(raw),
    credsOf: async (userId) => {
        const tools = nodeRequire('./firebirdTools.js') as Tools;
        const raw = await tools.getFirebirdCredentials(userId);
        if (!raw) return null;
        try {
            return tools.assertValidCredentials(raw);
        } catch {
            return null;
        }
    },
    read: async (creds, sql, values, o) => {
        const { assertReachableHost } = nodeRequire('./firebirdHost.mts') as typeof import('./firebirdHost.mts');
        const { runQuery } = nodeRequire('./firebirdClient.js') as { runQuery: (c: FirebirdCreds & { address: string }, sql: string, p: unknown[], o: { limit: number; timeoutMs: number }) => Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean }> };
        const address = await assertReachableHost(creds.host, creds.port).catch(() => { throw new DatabaseReadError('host_refused', 'This database server address is not allowed.'); });
        try {
            return await runQuery({ ...creds, address }, sql, values, o);
        } catch {
            // The driver's text can name the account; ours does not.
            throw new DatabaseReadError('read_failed', 'The database refused the read.');
        }
    },
});
