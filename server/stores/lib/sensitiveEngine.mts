/**
 * The engine side of sensitive columns (core/dataEngine/sensitiveFields.mts): wraps a data engine facade
 * (studioAppDbStore, datatableDbStore) so that
 *
 *   - every SensitiveParam the compiler bound is replaced, before the statement runs, by the value sealed under the
 *     key of the scope the rows belong to (`seal`) or by its blind index (`index`, under key version `slot`);
 *   - every value in a result that is sealed under that scope's key is opened, and the blind-index columns are left out.
 *
 * Values in clear pass through as they are, so a table whose conversion is still running reads in both forms.
 *
 * KEYS. The scope's key ring for the current asker (security/scopeSeal.mts): a member's own grant inside a request,
 * escrow for background work. On zero-knowledge with automations off, background work gets ScopeAutomationsOff
 * ("Automations are off for ..."), and the statement does not run. The ring is fetched once per call, and only when a
 * statement binds a sensitive value or a result holds a sealed one: a table without sensitive fields costs nothing.
 *
 * THE BLIND INDEX. HMAC-SHA384 under an index key derived (HKDF-SHA384) from each version of the scope key, over the
 * field key and the normalised value: `bi1.<base64url>`. A filter binds INDEX_SLOTS slots (the active version first,
 * then the older ones this asker holds), so rows written before a key rotation still match.
 *
 * SEALED VALUES are bound to the scope (`data.sensitive`, [scope type, scope id]); the key id names the version.
 */

import { createHmac, hkdfSync } from 'node:crypto';
import { EnvelopeError, isV2, kidOf, seal, openSync } from '../../security/envelope.mts';
import { ringCandidates, ringKeyFor, ringKid } from '../../security/keyRing.mts';
import { ringForScope, type ScopeTarget } from '../../security/scopeSeal.mts';
import { isBlindIndexColumn, isSensitiveParam, normaliseForIndex, type SensitiveParam } from './sensitiveFieldModel.mts';

export const PURPOSE = 'data.sensitive';
const INDEX_SALT = Buffer.from('beeflow:blind-index:v1');

type Row = Record<string, unknown>;
type Statement = { sql: string; params?: unknown[]; [k: string]: unknown };
export interface EngineFacade {
    query: (ownerId: string, entityId: string, sql: string, params?: unknown[]) => Promise<{ rows?: Row[]; [k: string]: unknown }>;
    exec: (ownerId: string, entityId: string, sql: string, params?: unknown[]) => Promise<unknown>;
    batch: (ownerId: string, entityId: string, statements: Statement[]) => Promise<unknown[]>;
    [k: string]: unknown;
}

/** Which scope's key seals the rows of this engine entity (an app id, a datatable scope key). Null: none. */
export type ScopeOfEntity = (entityId: string) => ScopeTarget | null;

function bindingsOf(scope: ScopeTarget): string[] {
    return [scope.type, scope.id];
}

function indexKey(key: Buffer, scope: ScopeTarget): Buffer {
    return Buffer.from(hkdfSync('sha384', key, INDEX_SALT, `${scope.type}:${scope.id}`, 48));
}

/** The blind index of one value under one key version. */
export function blindIndex(key: Buffer, scope: ScopeTarget, field: string, value: string): string {
    const ik = indexKey(key, scope);
    try {
        return 'bi1.' + createHmac('sha384', ik).update(`${field}\u0000${normaliseForIndex(value)}`).digest('base64url');
    } finally {
        ik.fill(0);
    }
}

/** The keys of the ring, the active version first. */
function versionsOf(ring: Buffer): Buffer[] {
    const kid = ringKid(ring);
    const active = kid ? ringKeyFor(ring, kid) : ring;
    return [active as Buffer, ...ringCandidates(ring).filter((k) => k !== active)];
}

class Keys {
    private ring: Buffer | null = null;
    readonly scope: ScopeTarget;
    constructor(scope: ScopeTarget) {
        this.scope = scope;
    }
    async load(purpose: 'read' | 'write' = 'write'): Promise<Buffer> {
        if (!this.ring) this.ring = await ringForScope(this.scope, purpose);
        return this.ring;
    }
    clear(): void {
        this.ring?.fill(0);
        this.ring = null;
    }
}

async function resolveParam(param: SensitiveParam, keys: Keys): Promise<string> {
    const ring = await keys.load();
    if (param.kind === 'seal') {
        return seal({ key: ring, kid: ringKid(ring) as string, purpose: PURPOSE, bindings: bindingsOf(keys.scope), plaintext: param.value, as: 'string' });
    }
    const versions = versionsOf(ring);
    return blindIndex(versions[param.slot] ?? (versions[0] as Buffer), keys.scope, param.field, param.value);
}

async function resolveParams(params: unknown[] | undefined, keys: Keys | null): Promise<unknown[] | undefined> {
    if (!Array.isArray(params) || !params.some(isSensitiveParam)) return params;
    if (!keys) throw new Error('a sensitive value was bound for rows that have no scope key');
    const out: unknown[] = [];
    for (const p of params) out.push(isSensitiveParam(p) ? await resolveParam(p, keys) : p);
    return out;
}

/** Does this cell hold a value sealed under this scope's key? */
function sealedHere(value: unknown, prefix: string): value is string {
    if (typeof value !== 'string' || !value.startsWith('e2.') || !isV2(value)) return false;
    return kidOf(value).startsWith(prefix);
}

/** Does any row carry a blind-index column or a value sealed under this scope (else the rows pass as they are)? */
function anyToOpen(rows: Row[], prefix: string | null): boolean {
    return rows.some((row) => Object.entries(row).some(([col, value]) => isBlindIndexColumn(col) || (prefix !== null && sealedHere(value, prefix))));
}

/** One cell opened with the scope's ring. Text that only looks sealed (or a version this asker does not hold) is shown as it is stored. */
function openCell(value: string, keys: Keys, ring: Buffer): unknown {
    try {
        return openSync({ value, purpose: PURPOSE, bindings: bindingsOf(keys.scope), resolveKey: (kid) => ringKeyFor(ring, kid), output: 'utf8' });
    } catch (err) {
        if (!(err instanceof EnvelopeError)) throw err;
        return value;
    }
}

/** Open the sealed cells of these rows and leave the blind-index columns out. */
export async function openRows(rows: Row[] | undefined, keys: Keys | null): Promise<Row[] | undefined> {
    if (!Array.isArray(rows) || rows.length === 0) return rows;
    const prefix = keys ? `${keys.scope.type}:${keys.scope.id}:` : null;
    if (!anyToOpen(rows, prefix)) return rows;
    const out: Row[] = [];
    for (const row of rows) {
        const next: Row = {};
        for (const [col, value] of Object.entries(row)) {
            if (isBlindIndexColumn(col)) continue;
            next[col] = keys && prefix && sealedHere(value, prefix) ? openCell(value, keys, await keys.load('read')) : value;
        }
        out.push(next);
    }
    return out;
}

/** The wrapped facade: same contract, with sensitive values sealed on the way in and opened on the way out. `raw` is the engine as it was. */
export function withSensitiveValues<E extends EngineFacade>(engine: E, scopeOf: ScopeOfEntity): E & { raw: E } {
    const keysFor = (entityId: string): Keys | null => {
        const scope = scopeOf(entityId);
        return scope ? new Keys(scope) : null;
    };
    async function query(ownerId: string, entityId: string, sql: string, params: unknown[] = []) {
        const keys = keysFor(entityId);
        try {
            const result = await engine.query(ownerId, entityId, sql, await resolveParams(params, keys));
            const rows = await openRows(result?.rows, keys);
            return rows === result?.rows ? result : { ...result, rows };
        } finally {
            keys?.clear();
        }
    }
    async function exec(ownerId: string, entityId: string, sql: string, params: unknown[] = []) {
        const keys = keysFor(entityId);
        try {
            return await engine.exec(ownerId, entityId, sql, await resolveParams(params, keys));
        } finally {
            keys?.clear();
        }
    }
    async function batch(ownerId: string, entityId: string, statements: Statement[]) {
        const keys = keysFor(entityId);
        try {
            const resolved: Statement[] = [];
            for (const st of Array.isArray(statements) ? statements : []) {
                const params = await resolveParams(st?.params, keys);
                resolved.push(params === st?.params ? st : { ...st, params });
            }
            const results = await engine.batch(ownerId, entityId, Array.isArray(statements) ? resolved : statements);
            const out: unknown[] = [];
            for (const r of Array.isArray(results) ? results : []) {
                const rows = (r as { rows?: Row[] } | null)?.rows;
                const opened = await openRows(rows, keys);
                out.push(opened === rows ? r : { ...(r as object), rows: opened });
            }
            return Array.isArray(results) ? out : results;
        } finally {
            keys?.clear();
        }
    }
    return { ...engine, query, exec, batch, raw: engine };
}

/** A Studio app's rows: the app's scope. */
export const appScopeOf: ScopeOfEntity = (appId) => (typeof appId === 'string' && appId ? { type: 'a', id: appId } : null);

/** A datatable scope key (`user:<id>`, `org:<id>`): the person's data, or the organisation's. */
export const datatableScopeOf: ScopeOfEntity = (entityId) => {
    if (typeof entityId !== 'string') return null;
    const i = entityId.indexOf(':');
    const kind = entityId.slice(0, i);
    const id = entityId.slice(i + 1);
    if (!id) return null;
    if (kind === 'user') return { type: 'ud', id };
    if (kind === 'org') return { type: 'o', id, orgId: id };
    return null;
};
