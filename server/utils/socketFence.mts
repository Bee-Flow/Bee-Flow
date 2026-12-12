/**
 * The socket fence: while the hooks say the current async context is fenced, a new connection
 * through `net` (`tls` and every HTTP client ride on it), a UDP send or connect and a DNS question
 * are refused, except to the hosts Bee Flow itself runs on:
 *
 *   - its database (`CORE_DATABASE_URL`, by default localhost:5432),
 *   - Redis (`REDIS_URL`),
 *   - its own object store (`RUSTFS_ENDPOINT`, stores/storageStore.js): a test of an action that
 *     reads or writes a stored file,
 *   - the shared browser (`BROWSER_WS_ENDPOINT`),
 *   - the telemetry exporter (`OTEL_EXPORTER_OTLP_*ENDPOINT`): a batch export that a fenced call
 *     happened to start is the process's own, not the call's,
 *   - any other endpoint of Bee Flow's own that a module adds with `allowOwnEndpoint(read)`,
 *
 * and unix sockets. A refused connection is destroyed in the next tick with the error code
 * `EOUTBOUNDREFUSED`, so a client that would wait for a time-out fails at once.
 *
 * An allowed connection (and an allowed DNS question) is made OUTSIDE the fenced context when the
 * hooks offer `outside`: a pooled database, Redis or storage socket that happens to open during a
 * test outlives it, and its events must not carry the test's context into later production work.
 *
 * Installed once per process on first use (a global symbol, so a cleared require cache cannot
 * patch twice); outside a fenced context every patched function is the original. The fence knows
 * nothing about who fences: `./testWorld.mts` passes the hooks.
 */

import net from 'node:net';
import dgram from 'node:dgram';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';

export const FENCE_ERROR_CODE = 'EOUTBOUNDREFUSED';

export type FenceHooks = {
    /** True when the current async context is fenced. */
    active: () => boolean;
    /** Told about every refusal: the door (`socket`, `udp`, `dns`) and the host, when known. */
    refused: (via: string, host: string | null) => void;
    /** Runs `fn` outside the fenced context: how an allowed connection is made. */
    outside?: <T>(fn: () => T) => T;
};

type Endpoint = { host: string; port: number };
/** Reads one of Bee Flow's own endpoints (a URL with a port or a known protocol), per call. */
export type OwnEndpointReader = () => string | undefined;
type State = { hooks: FenceHooks | null; installed: boolean; own?: OwnEndpointReader[] };

const KEY = Symbol.for('beeflow.socketFence');

function state(): State {
    const g = globalThis as unknown as Record<symbol, State | undefined>;
    let s = g[KEY];
    if (!s) {
        s = { hooks: null, installed: false, own: [] };
        Object.defineProperty(globalThis, KEY, { value: s, configurable: true, writable: false, enumerable: false });
    }
    return s;
}

/**
 * Keep one more of Bee Flow's own endpoints reachable in a fenced context (for example a second
 * database a later module runs on). `read` is asked on every check, so it may follow the env.
 * Returns the function that takes it off the list again.
 */
export function allowOwnEndpoint(read: OwnEndpointReader): () => void {
    const s = state();
    const own = (s.own ??= []);
    if (!own.includes(read)) own.push(read);
    return () => {
        const i = own.indexOf(read);
        if (i >= 0) own.splice(i, 1);
    };
}

function ownReads(): Array<string | undefined> {
    return (state().own ?? []).map((read) => {
        try {
            return read();
        } catch {
            return undefined;
        }
    });
}

// ── The hosts that stay reachable ──────────────────────────────────────────

const DEFAULT_DATABASE_URL = 'postgresql://beeflow:beeflow@localhost:5432/beeflow_core';
const PROTOCOL_PORTS: Record<string, number> = {
    'postgres:': 5432, 'postgresql:': 5432, 'redis:': 6379, 'rediss:': 6379,
    'ws:': 80, 'http:': 80, 'wss:': 443, 'https:': 443,
};

function endpointOf(raw: string | undefined): Endpoint | null {
    if (!raw) return null;
    try {
        const url = new URL(raw);
        const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
        const port = url.port ? Number(url.port) : PROTOCOL_PORTS[url.protocol];
        return host && Number.isFinite(port) ? { host, port } : null;
    } catch {
        return null;
    }
}

/**
 * Read per call: the env rarely changes, and a test may point it elsewhere. The endpoints added
 * with allowOwnEndpoint come last.
 */
export function allowedEndpoints(env: NodeJS.ProcessEnv = process.env): Endpoint[] {
    const raws = [
        env.CORE_DATABASE_URL || DEFAULT_DATABASE_URL, env.REDIS_URL, env.RUSTFS_ENDPOINT, env.BROWSER_WS_ENDPOINT,
        env.OTEL_EXPORTER_OTLP_ENDPOINT, env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
        env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT, env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT,
        ...ownReads(),
    ];
    return raws.map(endpointOf).filter((e): e is Endpoint => e !== null);
}

const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1']);

function sameHost(a: string, b: string): boolean {
    return a === b || (LOOPBACK_NAMES.has(a) && LOOPBACK_NAMES.has(b));
}

function endpointAllowed(host: string, port: number): boolean {
    const h = host.toLowerCase();
    return allowedEndpoints().some((e) => e.port === port && sameHost(e.host, h));
}

/**
 * True for one of Bee Flow's own endpoints, as the fence lets it through: the same host and,
 * when known, the same port. How a test run tells its own storage or browser call from egress.
 */
export function isOwnEndpoint(host: string | null | undefined, port: number | null | undefined): boolean {
    if (!host) return false;
    const h = host.replace(/^\[|\]$/g, '').toLowerCase();
    if (typeof port === 'number' && Number.isFinite(port) && port > 0) return endpointAllowed(h, port);
    return allowedEndpoints().some((e) => sameHost(e.host, h));
}

/** Run the real call of an allowed target outside the fenced context, when the hooks can. */
function asOwn<T>(hooks: FenceHooks, fn: () => T): T {
    return hooks.outside ? hooks.outside(fn) : fn();
}

function nameAllowed(host: string): boolean {
    const h = host.toLowerCase();
    if (net.isIP(h) || LOOPBACK_NAMES.has(h)) return true; // no question leaves the machine
    return allowedEndpoints().some((e) => sameHost(e.host, h));
}

// ── The patches ────────────────────────────────────────────────────────────

function refusal(host: string | null): NodeJS.ErrnoException {
    return Object.assign(new Error(`Outbound connection refused in a test (${host ?? 'unknown host'}).`), { code: FENCE_ERROR_CODE });
}

/** The active hooks, or null when the current context is not fenced. */
function fenced(): FenceHooks | null {
    const hooks = state().hooks;
    return hooks && hooks.active() ? hooks : null;
}

/** The target of a Socket#connect call: null host for a unix socket (or a pipe). */
function connectTarget(args: unknown[]): { host: string | null; port: number } {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (first && typeof first === 'object') {
        const o = first as { host?: unknown; port?: unknown; path?: unknown };
        if (o.path) return { host: null, port: 0 };
        return { host: typeof o.host === 'string' && o.host ? o.host : 'localhost', port: Number(o.port) };
    }
    if (typeof first === 'string' && !/^\d+$/.test(first)) return { host: null, port: 0 };
    return { host: typeof args[1] === 'string' ? args[1] : 'localhost', port: Number(first) };
}

function patchNet(): void {
    const proto = net.Socket.prototype as unknown as { connect: (...args: unknown[]) => net.Socket };
    const real = proto.connect;
    proto.connect = function fencedConnect(this: net.Socket, ...args: unknown[]): net.Socket {
        const hooks = fenced();
        if (!hooks) return real.apply(this, args);
        const { host, port } = connectTarget(args);
        if (host === null || endpointAllowed(host, port)) return asOwn(hooks, () => real.apply(this, args));
        hooks.refused('socket', host);
        const err = refusal(host);
        process.nextTick(() => this.destroy(err));
        return this;
    };
}

/** The address argument of a dgram send/connect: the last string after the message. */
function udpHost(args: unknown[], from: number): string | null {
    for (let i = args.length - 1; i >= from; i -= 1) if (typeof args[i] === 'string') return args[i] as string;
    return null;
}

function patchDgram(): void {
    const proto = dgram.Socket.prototype as unknown as Record<'send' | 'connect', (...args: unknown[]) => unknown>;
    for (const [name, from] of [['send', 1], ['connect', 0]] as const) {
        const real = proto[name];
        proto[name] = function fencedUdp(this: dgram.Socket, ...args: unknown[]): unknown {
            const hooks = fenced();
            if (!hooks) return real.apply(this, args);
            const host = udpHost(args, from);
            hooks.refused('udp', host);
            const err = refusal(host);
            const cb = [...args].reverse().find((a) => typeof a === 'function') as ((e: Error) => void) | undefined;
            if (cb) process.nextTick(cb, err);
            else process.nextTick(() => this.emit('error', err));
            return undefined;
        };
    }
}

const DNS_CALLS = [
    'lookup', 'lookupService', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCaa', 'resolveCname',
    'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse',
] as const;

type AnyFn = (...args: unknown[]) => unknown;

/** Wrap the DNS calls of one object: callback style when `promised` is false. */
function patchDnsObject(target: Record<string, unknown>, promised: boolean): void {
    for (const name of DNS_CALLS) {
        const real = target[name];
        if (typeof real !== 'function') continue;
        const fn = real as AnyFn;
        target[name] = function fencedDns(this: unknown, ...args: unknown[]): unknown {
            const hooks = fenced();
            const host = typeof args[0] === 'string' ? args[0] : null;
            // A reverse lookup always asks the network; a name only when it is not ours.
            const allowed = host !== null && name !== 'reverse' && nameAllowed(host);
            if (!hooks) return fn.apply(this, args);
            if (allowed) return asOwn(hooks, () => fn.apply(this, args));
            hooks.refused('dns', host);
            const err = refusal(host);
            if (promised) return Promise.reject(err);
            const cb = [...args].reverse().find((a) => typeof a === 'function') as ((e: Error) => void) | undefined;
            if (cb) process.nextTick(cb, err);
            return undefined;
        };
    }
}

function patchDns(): void {
    patchDnsObject(dns as unknown as Record<string, unknown>, false);
    patchDnsObject(dns.promises as unknown as Record<string, unknown>, true);
    patchDnsObject(dns.Resolver.prototype as unknown as Record<string, unknown>, false);
    patchDnsObject(dns.promises.Resolver.prototype as unknown as Record<string, unknown>, true);
}

/**
 * Install the fence (once per process) with the hooks that say when it holds. A later call only
 * replaces the hooks.
 */
export function installSocketFence(hooks: FenceHooks): void {
    const s = state();
    s.hooks = hooks;
    if (s.installed) return;
    s.installed = true;
    patchNet();
    patchDgram();
    patchDns();
    // ESM named imports of node:dns see the wrapped functions too.
    syncBuiltinESMExports();
}
