/**
 * The world a saved app test runs in: nothing that runs inside it reaches outside Bee Flow.
 *
 * `runInTestWorld(fn)` marks the async context (AsyncLocalStorage, the pattern of
 * appStudio/runLog/runTrace.mts). Inside it, three layers keep a test in:
 *
 *   1. At the source: safeFetch (both), fetchFixedEndpoint, configuredEndpointFetch,
 *      nextcloudFetch, the provider factory and the mail, approval and automation steps call
 *      `refuseInTestWorld(via, host)` before they do anything. It throws an error with the code
 *      `outbound_refused` and notes the refusal, so a step that swallows the error still fails its
 *      test.
 *   2. At the socket (./socketFence.mts): a new net or tls connection, a UDP send and a DNS
 *      question are refused, except to Bee Flow's own database, Redis, object store, the shared
 *      browser and the telemetry exporter (and endpoints added with allowOwnEndpoint), and to unix
 *      sockets. Refusals there are noted the same way. An allowed connection is opened outside
 *      the world, so a pooled socket does not carry the test's context into later work.
 *   3. Afterwards: the runner wraps a test in core/http/outboundProbe's runWithProbe; a connection
 *      that happened anyway (a reused socket the first layer never saw) makes the test an error
 *      `outbound_attempted`, naming the host only.
 *
 * Outside a test world every function here does nothing. One store per process (a global
 * symbol), so a cleared require cache cannot split it.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { installSocketFence } from './socketFence.mts';

export const OUTBOUND_REFUSED = 'outbound_refused';

/** The refusals kept per world; beyond it they are only counted. */
export const MAX_REFUSALS = 20;

export type Refusal = { via: string; host: string | null };
type World = { refusals: Refusal[]; extra: number };

export type WorldOutcome<T> =
    | { ok: true; value: T; refusals: Refusal[]; refusedMore: number }
    | { ok: false; error: unknown; refusals: Refusal[]; refusedMore: number };

const KEY = Symbol.for('beeflow.testWorld');
type Shared = { store: AsyncLocalStorage<World> };

function shared(): Shared {
    const g = globalThis as unknown as Record<symbol, Shared | undefined>;
    let s = g[KEY];
    if (!s) {
        s = { store: new AsyncLocalStorage<World>() };
        Object.defineProperty(globalThis, KEY, { value: s, configurable: true, writable: false, enumerable: false });
    }
    return s;
}

/** What a refusal at the source throws. `code` is the outcome a test reports. */
export class OutboundRefusedError extends Error {
    readonly code = OUTBOUND_REFUSED;
    readonly via: string;
    readonly host: string | null;
    constructor(via: string, host: string | null) {
        super(`A test does not reach outside Bee Flow (${via}${host ? `: ${host}` : ''}). Give the step a mocked answer instead.`);
        this.name = 'OutboundRefusedError';
        this.via = via;
        this.host = host;
    }
}

function note(world: World, via: string, host: string | null): void {
    if (world.refusals.length < MAX_REFUSALS) world.refusals.push({ via, host });
    else world.extra += 1;
}

/** True inside a test world. */
export function inTestWorld(): boolean {
    return shared().store.getStore() !== undefined;
}

/** The host of a URL, or null when it is none. */
export function hostOf(url: unknown): string | null {
    if (url === null || url === undefined || url === '') return null;
    try {
        return new URL(String(url)).hostname || null;
    } catch {
        return null;
    }
}

/**
 * Inside a test world: note the refusal and throw an OutboundRefusedError. Outside one: nothing.
 * `via` names the door (`fetch`, `provider`, `mail`, `automation`, ...), `host` the destination
 * when it is known.
 */
export function refuseInTestWorld(via: string, host: string | null = null): void {
    const world = shared().store.getStore();
    if (!world) return;
    note(world, via, host);
    throw new OutboundRefusedError(via, host);
}

function fenceHooks() {
    return {
        active: () => shared().store.getStore() !== undefined,
        refused: (via: string, host: string | null) => {
            const world = shared().store.getStore();
            if (world) note(world, via, host);
        },
        // An allowed connection is opened outside the world: a pooled socket outlives the test.
        outside: <T,>(fn: () => T): T => shared().store.exit(fn),
    };
}

/**
 * Run `fn` in a fresh test world. Never throws: the outcome carries the value or the error, and
 * every refusal noted while `fn` ran (at the source and at the socket).
 */
export async function runInTestWorld<T>(fn: () => Promise<T> | T): Promise<WorldOutcome<T>> {
    installSocketFence(fenceHooks());
    const world: World = { refusals: [], extra: 0 };
    try {
        const value = await shared().store.run(world, fn);
        return { ok: true, value, refusals: [...world.refusals], refusedMore: world.extra };
    } catch (error) {
        return { ok: false, error, refusals: [...world.refusals], refusedMore: world.extra };
    }
}
