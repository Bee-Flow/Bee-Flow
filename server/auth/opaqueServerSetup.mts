/**
 * The OPAQUE server setup: the server's long-term OPAQUE secret (its OPRF seed and key pair, and
 * the key the library's dummy answers for unknown accounts come from).
 *
 * Where it comes from, in this order:
 *   1. OPAQUE_SERVER_SETUP, when set: an operator's value always wins.
 *   2. The sealed config row `opaque_server_setup` (configStore.getSecret, AES-GCM under the
 *      master-key chain): shared by every replica and kept across restarts.
 *   3. Neither: one setup is made and stored with setSecretIfAbsent. Of two replicas racing to
 *      make one, exactly one value is stored and both read that one back.
 * There is no per-process setup any more: a setup that changes on restart turns every OPAQUE
 * account into an account that cannot sign in.
 *
 * The value is never logged. Its verdict (can this library read it?) is recorded by
 * auth/opaqueSetup.js, which the routes and the admin readiness read.
 */

import { createHmac, hkdfSync } from 'node:crypto';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const SETUP_CONFIG_KEY = 'opaque_server_setup';

export interface OpaqueLib {
    ready: Promise<unknown>;
    server: { createSetup: () => string };
    client: { startRegistration: (args: { password: string }) => { registrationRequest: string } };
}

export interface SetupStore {
    getSecret: (key: string) => Promise<string | null>;
    setSecretIfAbsent: (key: string, value: string) => Promise<string | null>;
}

export interface SetupDeps {
    opaqueLib?: OpaqueLib;
    configStore?: SetupStore;
    env?: Record<string, string | undefined>;
}

let resolved: string | null = null;
let source: 'env' | 'stored' | 'created' | null = null;
let loading: Promise<string> | null = null;

/**
 * The setup, loaded (and on first use made and stored) once per process. Rejects when the config
 * store cannot be read or written; the next call tries again.
 */
export function loadServerSetup(deps: SetupDeps = {}): Promise<string> {
    if (resolved) return Promise.resolve(resolved);
    loading ??= resolve(deps).catch((err: unknown) => {
        loading = null;
        throw err;
    });
    return loading;
}

async function resolve(deps: SetupDeps): Promise<string> {
    const lib = deps.opaqueLib ?? (nodeRequire('@serenity-kit/opaque') as OpaqueLib);
    await lib.ready;
    const env = deps.env ?? process.env;
    let value = env.OPAQUE_SERVER_SETUP || '';
    let from: typeof source = 'env';
    if (!value) {
        const store = deps.configStore ?? (nodeRequire('../stores/configStore') as SetupStore);
        value = (await store.getSecret(SETUP_CONFIG_KEY)) || '';
        from = 'stored';
        if (!value) {
            value = (await store.setSecretIfAbsent(SETUP_CONFIG_KEY, lib.server.createSetup())) || '';
            from = 'created';
        }
        if (!value) throw new Error('The OPAQUE server setup could not be stored.');
    }
    const { checkServerSetup } = nodeRequire('./opaqueSetup') as {
        checkServerSetup: (opts: { opaqueLib: OpaqueLib; serverSetup: string }) => { valid: boolean };
    };
    checkServerSetup({ opaqueLib: lib, serverSetup: value });
    resolved = value;
    source = from;
    return value;
}

/** The loaded setup. Throws before loadServerSetup has resolved: a route awaits it first. */
export function getServerSetup(): string {
    if (!resolved) throw new Error('The OPAQUE server setup is not loaded yet.');
    return resolved;
}

/** Where the loaded setup came from, for the boot log and the admin readiness. */
export function setupSource(): typeof source {
    return source;
}

/**
 * The key of the deterministic stand-ins for unknown accounts, derived from the setup: the same
 * on every replica and after every restart, and unknown outside the server.
 */
function fakeKey(): Buffer {
    return Buffer.from(hkdfSync('sha384', Buffer.from(getServerSetup()), Buffer.from('bf-opaque-v2|fake'), Buffer.from('bf-opaque-v2|unknown-account'), 48));
}

/** HMAC-SHA384(fake key, label | identifier as typed, lower-cased). */
export function fakeDigest(label: string, identifier: string): Buffer {
    return createHmac('sha384', fakeKey()).update(`${label}|${identifier.toLowerCase()}`).digest();
}

/** The OPAQUE identifier an unknown account is answered under. */
export function fakeIdentifier(identifier: string): string {
    return `bf:absent:${fakeDigest('id', identifier).subarray(0, 16).toString('hex')}`;
}

/** Test hook: forget the loaded setup. */
export function __resetForTests(): void {
    resolved = null;
    source = null;
    loading = null;
}
