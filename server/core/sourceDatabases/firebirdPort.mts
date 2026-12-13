/**
 * The Firebird side of a database source, as a port: the sources of an app (appStudio/warehouse/
 * databaseSource.mts) read a Firebird database with the owner's own Firebird connection, and that
 * connection, its host rule and its driver belong to integrations/ (a feature the App Studio may
 * not require). integrations/firebirdSourcePort.mts fills the port at boot (boot/featureRegistrations.js).
 *
 *   credsOf(userId)   the owner's Firebird connection of Settings → Connections, validated, or null
 *   read(creds, sql, values, { limit, timeoutMs })
 *                     one statement the server built, in a READ ONLY transaction, through the host
 *                     rule (the address of Bee Flow's own servers and link-local addresses are
 *                     refused); never the driver's text in an error
 */

export type FirebirdCreds = { host: string; port: number; database: string; user: string; password: string; charset: string };
export type FirebirdPort = {
    validate(raw: Record<string, unknown>): FirebirdCreds;
    credsOf(userId: string): Promise<FirebirdCreds | null>;
    read(creds: FirebirdCreds, sql: string, values: unknown[], o: { limit: number; timeoutMs: number }): Promise<{ rows: Array<Record<string, unknown>>; truncated: boolean }>;
};

let port: FirebirdPort | null = null;

export function setFirebirdPort(p: FirebirdPort | null): void {
    port = p;
}

/** The port, or the refusal that Firebird is not available in this installation. */
export function firebirdPort(): FirebirdPort {
    if (!port) throw new Error('Firebird sources are not available in this installation.');
    return port;
}
