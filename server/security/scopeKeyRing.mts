/**
 * The key ring of one scope (./keyRing.mts) for the current asker: the active version, which new content is sealed
 * under, and every older version this asker can open, so content sealed before a rotation stays readable.
 *
 *   const key = await scopeKeyRing({ type: 'p', id: projectId });   // a Buffer: seal with it as before
 *
 * The asker is the member of the current request (./scopeSession.mts) unless a session is passed. Without one, as in
 * every background job, only escrow opens a key. When escrow is off for the scope (the zero-knowledge tier, by the
 * owner's choice), such a job gets `scope_automations_off` (423) with a message that says so; it never gets a key, and
 * the caller writes nothing.
 */

import { createRequire } from 'node:module';
import { makeKeyRing, type KeyRing } from './keyRing.mts';
import { currentScopeSession } from './scopeSession.mts';
import { parseScopeKid, scopeKid, ScopeKeyUnavailable, type ScopeRef, type ScopeSession, type ScopeType } from './scopeKeyCore.mts';
import { scopeKeys, type ScopeKeys } from './scopeKeys.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../shared/httpErrors.js') as {
    HttpError: new (status: number, code: string, message?: string, details?: unknown) => Error & { status: number; code: string; details?: unknown };
};

export const AUTOMATIONS_OFF = 'scope_automations_off';

const SCOPE_NOUN: Record<ScopeType, string> = { p: 'this project', a: 'this app', ud: 'your personal data', o: 'this organisation' };

/** Background work may not open this scope: escrow ("allow automations") is off for it. */
export class ScopeAutomationsOff extends HttpError {
    constructor(scope: ScopeRef) {
        super(423, AUTOMATIONS_OFF, `Automations are off for ${SCOPE_NOUN[scope.type] ?? 'this content'}. A member can allow them in its settings.`, { scope: { type: scope.type, id: scope.id } });
        this.name = 'ScopeAutomationsOff';
    }
}

export interface RingInput extends ScopeRef {
    /** The asker. Left out: the member of the current request, or nobody outside a request. */
    session?: ScopeSession | null;
    purpose?: 'read' | 'write';
    orgId?: string | null;
    keys?: Pick<ScopeKeys, 'getScopeKey' | 'resolveKid'>;
}

/** The kid a value without one was sealed under: a project's version 1 (the key it had before keys were stored). */
function legacyKidOf(scope: ScopeRef): string | null {
    return scope.type === 'p' ? scopeKid('p', scope.id, 1) : null;
}

/** Load the ring. Throws ScopeKeyUnavailable (a member without the key) or ScopeAutomationsOff (no member at all). */
export async function scopeKeyRing({ type, id, session, purpose = 'read', orgId, keys = scopeKeys() }: RingInput): Promise<KeyRing> {
    const asker = session === undefined ? currentScopeSession() : session;
    let active: { key: Buffer; kid: string };
    try {
        active = await keys.getScopeKey({ type, id, session: asker, purpose, orgId });
    } catch (err) {
        if (err instanceof ScopeKeyUnavailable && !asker) throw new ScopeAutomationsOff({ type, id });
        throw err;
    }
    const map = new Map<string, Buffer>([[active.kid, active.key]]);
    const version = parseScopeKid(active.kid)?.version ?? 1;
    for (let v = 1; v < version; v += 1) {
        const kid = scopeKid(type, id, v);
        try {
            const key = await keys.resolveKid(kid, { session: asker });
            if (key) map.set(kid, key);
        } catch (err) {
            // An older version this asker cannot open: its content waits for someone who can.
            if (!(err instanceof ScopeKeyUnavailable)) throw err;
        }
    }
    try {
        return makeKeyRing({ kid: active.kid, keys: map, legacyKid: legacyKidOf({ type, id }) });
    } finally {
        for (const key of map.values()) key.fill(0);
    }
}

/** Is this error "the scope key cannot be had" (no grant, or automations off), as opposed to a fault? */
export function isScopeKeyRefusal(err: unknown): boolean {
    const code = (err as { code?: unknown } | null)?.code;
    return code === AUTOMATIONS_OFF || code === 'scope_key_unavailable';
}
