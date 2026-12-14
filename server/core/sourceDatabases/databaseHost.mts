/**
 * Where a database source may connect (appStudio/warehouse/databaseSource.mts; the Firebird host
 * rule in integrations/firebirdHost.mts shares the refusal of Bee Flow's own services). The host and the port are what the owner
 * typed in a saved connection, so every address the host stands for is checked, and the caller
 * dials the address returned here: the connection goes where the check looked (no second DNS
 * answer, so no rebinding).
 *
 *   - link-local and cloud-metadata addresses: refused in every mode (linkLocalGuard.mts)
 *   - private and loopback addresses: allowed on a self-hosted server, where the database sits in
 *     the customer's network; in cloud mode refused unless the operator lists the host
 *     (STUDIO_WH_DB_ALLOWED_HOSTS) or allows them (STUDIO_WH_DB_ALLOW_PRIVATE_HOSTS=1)
 *   - Bee Flow's OWN services, in every mode: the address and port of its Redis, its sidecars (the
 *     guard, the classifier, the reranker, the document converter, the search service, the
 *     browser) and its object store are never a source, and neither is a server named in
 *     STUDIO_WH_DB_BLOCKED_HOSTS (host:port, comma list)
 *   - Bee Flow's own databases: the server they sit on is refused, unless the operator sets
 *     STUDIO_WH_DB_ALLOW_OWN_SERVER=1 (a business database on the same Postgres server). Even then
 *     the database itself stays refused: a source never reads the core database or an app's
 *     database, whatever account it uses.
 */

import { createRequire } from 'node:module';
import { isLinkLocalOrMetadataAddress, resolveHostAddresses } from '../http/linkLocalGuard.mts';

const nodeRequire = createRequire(import.meta.url);
const { isForbiddenAddress, normalizeHostname } = nodeRequire('../http/ssrfGuard.js') as {
    isForbiddenAddress: (ip: unknown) => boolean;
    normalizeHostname: (host: unknown) => { kind: 'ip4' | 'ip6' | 'name'; canonical: string | null };
};
const { parseIPv6 } = nodeRequire('../http/ssrfGuardParseIPv6.js') as { parseIPv6: (text: string) => number[] | null };

type LookupAll = (host: string, opts: { all: true }) => Promise<Array<{ address: string; family: number }>>;
type Target = { host: string; port: number; database: string | null };

let hostLookup: LookupAll | null = null;
let ownOverride: (() => Target[]) | null = null;

/** The environment values that name Bee Flow's own databases, and its other services. */
const DATABASE_ENV = ['CORE_DATABASE_URL', 'DATABASE_URL', 'STUDIO_APP_DATABASE_URL', 'MONITORING_DATABASE_URL'] as const;
const SERVICE_ENV = [
    'REDIS_URL', 'PII_SERVICE_URL', 'CLASSIFY_SERVICE_URL', 'RERANKER_URL', 'OFFICE_RENDER_URL', 'SEARCH_SERVICE_URL',
    'WHISPERX_URL', 'BROWSER_WS_ENDPOINT', 'RUSTFS_ENDPOINT', 'EMBED_API_URL',
] as const;
const DEFAULT_PORTS: Readonly<Record<string, number>> = Object.freeze({ 'postgres:': 5432, 'postgresql:': 5432, 'redis:': 6379, 'rediss:': 6379, 'http:': 80, 'https:': 443, 'ws:': 80, 'wss:': 443 });

/** A URL or `host:port` as a target; null when it names no host. */
function targetOf(text: string): Target | null {
    const raw = text.trim();
    if (!raw) return null;
    try {
        const url = new URL(raw.includes('://') ? raw : `tcp://${raw}`);
        const host = url.hostname.replace(/^\[|\]$/g, '');
        if (!host) return null;
        const port = url.port ? Number(url.port) : DEFAULT_PORTS[url.protocol] ?? 0;
        const database = url.pathname.length > 1 ? decodeURIComponent(url.pathname.slice(1)) : null;
        return { host, port, database };
    } catch {
        return null;
    }
}

function targetsOf(names: readonly string[], env: Record<string, string | undefined>): Target[] {
    return names.flatMap((n) => { const t = targetOf(env[n] ?? ''); return t ? [t] : []; });
}

/** Operator knobs, read per call. */
export function allowedDatabaseHosts(env: Record<string, string | undefined> = process.env): string[] {
    return (env.STUDIO_WH_DB_ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
}
const allowPrivate = (env: Record<string, string | undefined>): boolean => env.STUDIO_WH_DB_ALLOW_PRIVATE_HOSTS === '1' || (env.DEPLOYMENT_MODE || 'cloud') !== 'cloud';
const allowOwnServer = (env: Record<string, string | undefined>): boolean => env.STUDIO_WH_DB_ALLOW_OWN_SERVER === '1';

async function addressesOf(host: string): Promise<string[]> {
    try {
        return await resolveHostAddresses(host, hostLookup || undefined);
    } catch {
        return [];
    }
}

const sameAddress = (a: string, b: string): boolean => a.toLowerCase().replace(/^::ffff:/, '') === b.toLowerCase().replace(/^::ffff:/, '');

/**
 * True for an address that means "this machine": loopback (127.0.0.0/8, ::1) or unspecified
 * (0.0.0.0/8, ::), in any spelling, IPv4-mapped IPv6 included.
 */
export function isThisMachine(address: string): boolean {
    const { kind, canonical } = normalizeHostname(String(address).trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, ''));
    if (kind === 'name' || canonical === null) return false;
    if (kind === 'ip4') {
        const first = Number(canonical.split('.')[0]);
        return first === 127 || first === 0;
    }
    const bytes = parseIPv6(canonical);
    if (!bytes) return false;
    if (bytes.slice(0, 15).every((x) => x === 0)) return bytes[15] === 0 || bytes[15] === 1;
    const mapped = bytes.slice(0, 10).every((x) => x === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
    return mapped && (bytes[12] === 127 || bytes[12] === 0);
}

/**
 * Does `target` (as addresses and a port) sit on the same address and port as `own`? Port 0
 * (unknown) matches any. When an own address is this machine (loopback or unspecified), every
 * loopback or unspecified address of the target is the same machine.
 */
async function sitsOn(addresses: readonly string[], port: number, own: Target): Promise<boolean> {
    if (own.port && port && own.port !== port) return false;
    const ownAddresses = await addressesOf(own.host);
    if (ownAddresses.some(isThisMachine) && addresses.some(isThisMachine)) return true;
    return ownAddresses.some((o) => addresses.some((a) => sameAddress(a, o)));
}

export type OwnServiceRefusal = 'own_service' | 'own_database';

/**
 * The refusal of an address that is one of Bee Flow's own: its services always, its databases
 * unless the operator allowed the server and the database named is another. Answers null when the
 * address is not one of them.
 */
export async function ownServiceRefusal(addresses: readonly string[], port: number, database: string | null, env: Record<string, string | undefined> = process.env): Promise<OwnServiceRefusal | null> {
    const services = [...(ownOverride ? ownOverride() : targetsOf(SERVICE_ENV, env)), ...(env.STUDIO_WH_DB_BLOCKED_HOSTS || '').split(',').flatMap((h) => { const t = targetOf(h); return t ? [t] : []; })];
    for (const own of services) if (await sitsOn(addresses, port, own)) return 'own_service';
    for (const own of targetsOf(DATABASE_ENV, env)) {
        if (!(await sitsOn(addresses, port, own))) continue;
        const ownNames = targetsOf(DATABASE_ENV, env).map((t) => (t.database ?? '').toLowerCase()).filter(Boolean);
        if (!allowOwnServer(env) || !database || ownNames.includes(database.toLowerCase())) return 'own_database';
    }
    return null;
}

export class DatabaseHostError extends Error {
    readonly code: string;
    constructor(code: string, message: string) {
        super(message);
        this.name = 'DatabaseHostError';
        this.code = code;
    }
}

/**
 * Resolve the host, check every address it stands for, and answer the one to dial. `port` and
 * `database` are what the connection names (for the refusal of Bee Flow's own servers).
 */
export async function assertDatabaseHost(host: string, port: number, database: string | null = null, env: Record<string, string | undefined> = process.env): Promise<string> {
    const addresses = await addressesOf(host);
    if (addresses.length === 0) throw new DatabaseHostError('host_unresolved', 'The database server name could not be resolved.');
    if (addresses.some((a) => isLinkLocalOrMetadataAddress(a))) throw new DatabaseHostError('host_refused', 'This database server address is not allowed.');
    const own = await ownServiceRefusal(addresses, port, database, env);
    if (own) throw new DatabaseHostError('host_refused', 'This address is one of Bee Flow\'s own servers, which is never a source.');
    const listed = allowedDatabaseHosts(env).includes(host.toLowerCase());
    if (!listed && !allowPrivate(env) && addresses.some((a) => isForbiddenAddress(a))) {
        throw new DatabaseHostError('host_private', 'This database server is on a private network address, which this server does not connect to. '
            + 'The operator can allow it with STUDIO_WH_DB_ALLOW_PRIVATE_HOSTS=1 or by listing the host in STUDIO_WH_DB_ALLOWED_HOSTS.');
    }
    return addresses[0];
}

/** Test seams: the resolver the checks use (null = dns.lookup) and the list of Bee Flow's own services (null = from the environment). */
export function _setDatabaseHostLookupForTests(fn: LookupAll | null): void {
    hostLookup = fn;
}
export function _setOwnServicesForTests(fn: (() => Array<{ host: string; port: number; database: string | null }>) | null): void {
    ownOverride = fn;
}
