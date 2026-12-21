/**
 * The actor comes from the authenticated write path. An internal write with
 * no actor still meets all rules, and cannot grant a restricted transition.
 * Scope it to the app id so a nested action cannot lend another app its role.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Actor, Review } from './review.mts';

const writers = new AsyncLocalStorage<{ appId: string; actor: Actor }>();

export function actorFor(appId: string): Actor {
    const current = writers.getStore();
    return current?.appId === appId ? current.actor : {};
}

export function asWriter<T>(appId: string, viewer: unknown, reviews: Review[], write: () => T, options?: Pick<Actor, 'ruleVersion' | 'operation'>): T {
    const role = (viewer as { role?: unknown } | null)?.role;
    return writers.run({ appId, actor: { role: typeof role === 'string' ? role : null, reviews, ...options } }, write);
}

export function reviewOf(table: unknown, id: unknown, version: unknown): Review[] {
    const tableId = (table as { id?: unknown } | null)?.id;
    if (typeof tableId !== 'string' || typeof id !== 'string' || !id || typeof version !== 'string' || !version) return [];
    return [{ tableId, id, version }];
}
