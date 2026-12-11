/**
 * Seal and open a value under the key of the scope it belongs to (a person's data `ud`, a project `p`, a Studio app
 * `a`, an organisation `o`), in the envelope format with a key id (./envelope.mts). The one helper for content that is
 * always encrypted (run logs, Cowork results, app files, cached query results, sensitive columns): the caller names
 * the scope, a stable purpose and the bindings that pin the value to its place; this module finds the key.
 *
 *   const stored = await sealForScope({ type: 'a', id: appId }, { purpose: 'studio.dataset_cache', bindings: [appId, cacheKey], plaintext });
 *   const text = await openForScope(stored, { purpose: 'studio.dataset_cache', bindings: [appId, cacheKey] });
 *
 * WHO OPENS. The member of the current request (./scopeSession.mts) through their own grant, background work through
 * the scope's escrow. Without either (zero-knowledge, automations off, nobody signed in) a seal or an open throws
 * ScopeAutomationsOff (423 `scope_automations_off`, "Automations are off for ..."); a member without a grant gets
 * `scope_key_unavailable`. Nothing is ever written in clear because a key was missing.
 *
 * BOTH FORMS. `openForScope` returns a value that is not an envelope as it is: rows written before a surface was
 * sealed stay readable until the conversion jobs reach them. The same holds for `openBytesForScope`.
 */

import { createRequire } from 'node:module';
import { isV2, open, seal, kidOf, EnvelopeError, type Binding } from './envelope.mts';
import { ringKeyFor, ringKid } from './keyRing.mts';
import { parseScopeKid, ScopeKeyUnavailable, type ScopeRef } from './scopeKeyCore.mts';
import { AUTOMATIONS_OFF, ScopeAutomationsOff, scopeKeyRing } from './scopeKeyRing.mts';
import { currentScopeSession } from './scopeSession.mts';
import { scopeKeys } from './scopeKeys.mts';

const nodeRequire = createRequire(import.meta.url);

export interface ScopeTarget extends ScopeRef {
    /** The organisation of the scope, when the caller knows it (used when the scope gets its key now). */
    orgId?: string | null;
}

export interface SealOptions {
    purpose: string;
    bindings: readonly Binding[];
}

type EnsureScope = (scope: ScopeRef & { orgId?: string | null }) => Promise<unknown>;
let ensureOverride: EnsureScope | null = null;
const ensureScope = (): EnsureScope => ensureOverride ?? (nodeRequire('./scopeMembership.mts') as { ensureScope: EnsureScope }).ensureScope;

/**
 * The key ring of a scope for the current asker, created on first use where that is the rule. A scope that cannot
 * get its key now (a new zero-knowledge account asked by background work) is the refusal.
 */
export async function ringForScope(scope: ScopeTarget, purpose: 'read' | 'write' = 'write'): Promise<Buffer> {
    const row = await ensureScope()(scope);
    if (!row && !currentScopeSession()) throw new ScopeAutomationsOff(scope);
    return scopeKeyRing({ type: scope.type, id: scope.id, purpose, orgId: scope.orgId ?? undefined });
}

/** Seal text under the active key of the scope. */
export async function sealForScope(scope: ScopeTarget, { purpose, bindings, plaintext }: SealOptions & { plaintext: string }): Promise<string> {
    const ring = await ringForScope(scope);
    try {
        return seal({ key: ring, kid: ringKid(ring) as string, purpose, bindings, plaintext, as: 'string' });
    } finally {
        ring.fill(0);
    }
}

/** Seal bytes (a file) under the active key of the scope: the bytes form of the envelope. */
export async function sealBytesForScope(scope: ScopeTarget, { purpose, bindings, plaintext }: SealOptions & { plaintext: Buffer }): Promise<Buffer> {
    const ring = await ringForScope(scope);
    try {
        return seal({ key: ring, kid: ringKid(ring) as string, purpose, bindings, plaintext, as: 'bytes' });
    } finally {
        ring.fill(0);
    }
}

/** The key a stored value names, for the current asker. Background work without escrow gets the refusal. */
export async function keyForKid(kid: string): Promise<Buffer | null> {
    const session = currentScopeSession();
    try {
        return await scopeKeys().resolveKid(kid, { session });
    } catch (err) {
        if (err instanceof ScopeKeyUnavailable && !session) {
            const named = parseScopeKid(kid);
            if (named) throw new ScopeAutomationsOff({ type: named.type, id: named.id });
        }
        throw err;
    }
}

/** Open text sealed by `sealForScope`; a value that is not an envelope is returned as it is. */
export async function openForScope<T>(value: T | string, { purpose, bindings }: SealOptions): Promise<T | string> {
    if (typeof value !== 'string' || !isV2(value)) return value;
    return open({ value, purpose, bindings, resolveKey: keyForKid, output: 'utf8' });
}

/** Open bytes sealed by `sealBytesForScope`; bytes that are not an envelope are returned as they are. */
export async function openBytesForScope(value: Buffer, { purpose, bindings }: SealOptions): Promise<Buffer> {
    if (!isV2(value)) return value;
    return open({ value, purpose, bindings, resolveKey: keyForKid, output: 'buffer' });
}

/** Is this stored value sealed (an envelope with a key id)? */
export function isSealed(value: unknown): boolean {
    return (typeof value === 'string' || Buffer.isBuffer(value)) && isV2(value);
}

/** The scope a sealed value names, or null. */
export function scopeOfSealed(value: unknown): ScopeRef | null {
    if (!isSealed(value)) return null;
    const named = parseScopeKid(kidOf(value));
    return named ? { type: named.type, id: named.id } : null;
}

/** Is this error the refusal of a scope key (automations off, no grant)? */
export function isScopeRefusal(err: unknown): boolean {
    const code = (err as { code?: unknown } | null)?.code;
    return code === AUTOMATIONS_OFF || code === 'scope_key_unavailable';
}

/** Is this error a value that does not open (another key, another place, a changed value)? */
export function isUnopenable(err: unknown): boolean {
    return err instanceof EnvelopeError;
}

/** A sealed value opened with a ring the caller already holds (the key it names, from the ring). Sync. */
export function ringKeyOf(ring: Buffer, value: string | Buffer): Buffer | null {
    return ringKeyFor(ring, kidOf(value));
}

export function __setEnsureScopeForTests(fn: EnsureScope | null): void {
    ensureOverride = fn;
}
