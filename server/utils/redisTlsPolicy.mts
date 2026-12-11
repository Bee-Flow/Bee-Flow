/**
 * Whether the Redis client (db.js) verifies the certificate of a `rediss://` server.
 *
 *   REDIS_TLS_STRICT=1   always verify
 *   REDIS_TLS_STRICT=0   never verify (the escape hatch for a server whose CA cannot be added;
 *                        the connection stays encrypted, one warning at the first connection)
 *   unset                verify once the crypto transition window has closed
 *                        (security/cryptoTransition.mts); while it is open a connection whose
 *                        certificate does not verify is still used, with a warning, and counted
 *
 * The trust store is Node's: a private CA (a managed Redis with an internal CA) is added with
 * NODE_EXTRA_CA_CERTS. The window's state comes in through connectTransition() once boot has
 * read it; until then it counts as open, so nothing is refused on a date nobody has read yet.
 *
 * `tlsOptions()` hands ioredis an object whose `rejectUnauthorized` is read at every connect
 * (ioredis copies the tls options into each tls.connect call), so a reconnect after the window
 * closed verifies without a new client. A connection that is already up when the window turns
 * out to be closed is dropped by checkConnection(), and its reconnect verifies.
 *
 * The policy watches every client db.js hands it (watch(): the shared client, and through its
 * duplicate() every subscriber made from it), so each connection is looked at as it comes up.
 *
 * No store, no other module: db.js loads this before anything else, and boot hands in the
 * window (boot/startupRedisTls.js).
 */

export type RedisTlsMode = 'strict' | 'off' | 'transition';

interface LogPort { warn: (...args: unknown[]) => void; error: (...args: unknown[]) => void }

/** What checkConnection found: nothing to say, allowed though unverified, or dropped. */
export type ConnectionVerdict = 'verified' | 'not_tls' | 'unverified_allowed' | 'refused';

interface RedisLike {
    /** ioredis' socket: a TLSSocket (authorized, authorizationError) for rediss://, a plain one otherwise. */
    stream?: unknown;
    disconnect: (reconnect?: boolean) => void;
}
interface TlsSocketLike { authorized?: unknown; authorizationError?: unknown }
/** The part of an ioredis client watch() uses. */
export interface WatchableRedis extends RedisLike {
    on: (event: 'connect', listener: () => void) => unknown;
    once: (event: 'end', listener: () => void) => unknown;
    duplicate: (...args: never[]) => unknown;
}

export interface TransitionPort {
    isFallbackOpen: () => boolean;
    noteLegacyUse: (kind: 'redis_tls_unverified', detail?: string) => void;
}

/** REDIS_TLS_STRICT as a mode: 1/true always verifies, 0/false never does, anything else follows the window. */
export function redisTlsMode(env: Record<string, string | undefined> = process.env): RedisTlsMode {
    const raw = String(env.REDIS_TLS_STRICT ?? '').trim().toLowerCase();
    if (raw === '1' || raw === 'true') return 'strict';
    if (raw === '0' || raw === 'false') return 'off';
    return 'transition';
}

export function createRedisTlsPolicy({ mode, log }: { mode: RedisTlsMode; log: LogPort }) {
    let transition: TransitionPort | null = null;
    const clients = new Set<RedisLike>();
    let warnedUnverified = false;
    let warnedOff = false;

    /** Is the certificate verified on the next connect? */
    function verifies(): boolean {
        if (mode === 'strict') return true;
        if (mode === 'off') return false;
        return transition ? !transition.isFallbackOpen() : false;
    }

    /**
     * Look at a connection that just came up. Unverified and the window closed: drop it, so the
     * reconnect verifies.
     */
    function checkConnection(client: RedisLike | null | undefined): ConnectionVerdict {
        const stream = client?.stream as TlsSocketLike | null | undefined;
        if (!client || !stream || typeof stream.authorized !== 'boolean') return 'not_tls';
        if (stream.authorized) return 'verified';
        const reason = String(stream.authorizationError ?? 'certificate not verified');
        if (mode === 'off') {
            if (!warnedOff) {
                warnedOff = true;
                log.warn(`[DB] Redis TLS: the server certificate is not verified (${reason}) because REDIS_TLS_STRICT=0. The connection is encrypted but not authenticated.`);
            }
            return 'unverified_allowed';
        }
        if (verifies()) {
            log.error(`[DB] Redis TLS: the server certificate does not verify (${reason}); reconnecting with verification. Add the CA with NODE_EXTRA_CA_CERTS, or set REDIS_TLS_STRICT=0 to accept it unverified.`);
            client.disconnect(true);
            return 'refused';
        }
        transition?.noteLegacyUse('redis_tls_unverified', 'redis');
        if (!warnedUnverified) {
            warnedUnverified = true;
            log.warn(`[DB] Redis TLS: the server certificate does not verify (${reason}). Accepted during the crypto transition window only; afterwards the connection is refused. Add the CA with NODE_EXTRA_CA_CERTS, or set REDIS_TLS_STRICT=0.`);
        }
        return 'unverified_allowed';
    }

    /**
     * Look at every connection of this client as it comes up, and of each client its duplicate()
     * makes (a subscriber). Returns the client.
     */
    function watch<C extends WatchableRedis>(client: C): C {
        clients.add(client);
        client.on('connect', () => { checkConnection(client); });
        client.once('end', () => { clients.delete(client); });
        const duplicate = client.duplicate.bind(client) as (...args: unknown[]) => unknown;
        client.duplicate = ((...args: unknown[]) => watch(duplicate(...args) as WatchableRedis)) as C['duplicate'];
        return client;
    }

    return {
        mode,
        verifies,
        checkConnection,
        watch,
        /** The `tls` options of a rediss:// client: `rejectUnauthorized` is decided at each connect. */
        tlsOptions(): { readonly rejectUnauthorized: boolean } {
            return { get rejectUnauthorized() { return verifies(); } };
        },
        /**
         * Boot hands in the transition window once its start is known, then the open connections
         * are looked at again (they came up while the window counted as open).
         */
        connectTransition(port: TransitionPort, also: Iterable<RedisLike | null | undefined> = []): ConnectionVerdict[] {
            transition = port;
            return [...clients, ...also].map((c) => checkConnection(c));
        },
    };
}

export type RedisTlsPolicy = ReturnType<typeof createRedisTlsPolicy>;
