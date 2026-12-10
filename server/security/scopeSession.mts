/**
 * Who is asking for a scope key, without forty call sites growing a parameter.
 *
 * `withScopeSession` (mounted in boot/session.js after the session middleware) runs the rest of a request inside an
 * AsyncLocalStorage that knows the request's session. `currentScopeSession()` answers the signed-in member and the key
 * their session holds (./scopeKeyCore.mts `sessionOf`), read at the moment of asking, so an unlock earlier in the same
 * request counts. Outside a request (a scheduled automation, a boot job, a queue worker) it answers null: such code
 * reaches a scope key only through escrow, which is the rule for background work.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { sessionOf, type ScopeSession } from './scopeKeyCore.mts';

type SessionLike = Parameters<typeof sessionOf>[0];
const store = new AsyncLocalStorage<{ session: () => SessionLike }>();

/** Express middleware: the rest of the request can ask `currentScopeSession()`. */
export function withScopeSession(req: { session?: SessionLike }, _res: unknown, next: () => void): void {
    store.run({ session: () => req.session ?? null }, next);
}

/** Run `fn` as this member (a test, or code that holds a session outside a request). */
export function runWithScopeSession<T>(session: SessionLike, fn: () => T): T {
    return store.run({ session: () => session }, fn);
}

/** Run `fn` as background work: no member, so only escrow opens a scope key. */
export function runWithoutScopeSession<T>(fn: () => T): T {
    return store.run({ session: () => null }, fn);
}

/** The member of the current request, or null outside one. */
export function currentScopeSession(): ScopeSession | null {
    const ctx = store.getStore();
    return ctx ? sessionOf(ctx.session()) : null;
}
