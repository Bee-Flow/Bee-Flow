/**
 * Where scope keys are kept (security/scopeKeys.mts is the service; this file holds rows, never key material in the
 * clear).
 *
 *   scope_keys         one row per version of a scope's key: the key id, the scope it belongs to, and, when the
 *                      scope allows the server to open it, the key wrapped under the organisation's root key
 *   scope_key_grants   the same key wrapped to one member's public key; `pending` while it waits for someone who
 *                      holds the key (or for the member's own key pair)
 *   user_kem_keys      a member's key pair: the public half, and the private half wrapped under the member's own key
 *
 * One version per scope is `active` (a partial unique index holds that), and one key pair per member.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Row = Record<string, unknown>;
type Result = { rows: Row[]; rowCount?: number | null };
type Query = (sql: string, params?: unknown[]) => Promise<Result>;
type Client = { query: Query };
type Db = {
    getAll: (sql: string, params?: unknown[]) => Promise<Row[]>;
    run: (sql: string, params?: unknown[]) => Promise<{ rowCount?: number | null } | undefined>;
    withTransaction: <T>(fn: (client: Client) => Promise<T>) => Promise<T>;
};

export const SCOPE_KEYS_DDL: readonly string[] = Object.freeze([
    `CREATE TABLE IF NOT EXISTS scope_keys (
        kid TEXT PRIMARY KEY,
        scope_type TEXT NOT NULL,
        scope_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        org_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
        escrow_wrap TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        retired_at TIMESTAMPTZ,
        escrow_enabled_by TEXT,
        escrow_enabled_at TIMESTAMPTZ,
        UNIQUE (scope_type, scope_id, version)
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_scope_keys_one_active ON scope_keys (scope_type, scope_id) WHERE status = 'active'`,
    'CREATE INDEX IF NOT EXISTS idx_scope_keys_org ON scope_keys (org_id)',
    `CREATE TABLE IF NOT EXISTS scope_key_grants (
        kid TEXT NOT NULL REFERENCES scope_keys(kid) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        wrap TEXT,
        user_kem_kid TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('active', 'pending')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (kid, user_id)
    )`,
    'CREATE INDEX IF NOT EXISTS idx_scope_key_grants_user ON scope_key_grants (user_id, status)',
    `CREATE TABLE IF NOT EXISTS user_kem_keys (
        user_id TEXT NOT NULL,
        kid TEXT NOT NULL,
        public_key TEXT NOT NULL,
        private_wrap TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
        PRIMARY KEY (user_id, kid)
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_user_kem_keys_one_active ON user_kem_keys (user_id) WHERE status = 'active'`,
]);

export interface ScopeKeyRow {
    kid: string;
    scopeType: string;
    scopeId: string;
    version: number;
    orgId: string;
    status: 'active' | 'retired';
    escrowWrap: string | null;
    escrowEnabledBy: string | null;
}

export interface GrantRow { kid: string; userId: string; wrap: string | null; userKemKid: string | null; status: 'active' | 'pending' }
export interface KemKeyRow { userId: string; kid: string; publicKey: string; privateWrap: string; status: 'active' | 'retired' }
export interface NewScopeKey { kid: string; scopeType: string; scopeId: string; version: number; orgId: string; escrowWrap: string | null; escrowEnabledBy: string | null }
export interface NewGrant { kid: string; userId: string; wrap: string | null; userKemKid: string | null }

const text = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function keyOf(r: Row): ScopeKeyRow {
    return {
        kid: String(r.kid), scopeType: String(r.scope_type), scopeId: String(r.scope_id), version: Number(r.version), orgId: String(r.org_id),
        status: r.status === 'retired' ? 'retired' : 'active', escrowWrap: text(r.escrow_wrap), escrowEnabledBy: text(r.escrow_enabled_by),
    };
}
const grantOfRow = (r: Row): GrantRow => ({ kid: String(r.kid), userId: String(r.user_id), wrap: text(r.wrap), userKemKid: text(r.user_kem_kid), status: r.status === 'active' ? 'active' : 'pending' });
const kemOf = (r: Row): KemKeyRow => ({ userId: String(r.user_id), kid: String(r.kid), publicKey: String(r.public_key), privateWrap: String(r.private_wrap), status: r.status === 'retired' ? 'retired' : 'active' });

const KEY_COLUMNS = 'kid, scope_type, scope_id, version, org_id, status, escrow_wrap, escrow_enabled_by';

const all = async (query: Query, sql: string, params: unknown[]): Promise<Row[]> => (await query(sql, params)).rows;
const count = async (query: Query, sql: string, params: unknown[]): Promise<number> => (await query(sql, params)).rowCount ?? 0;

/** The versions of a scope's key. */
function keyOps(query: Query) {
    return {
        /** The version new content is written under, or null when the scope has no key. `lock` holds the row for this transaction. */
        async activeKey(scopeType: string, scopeId: string, { lock = false } = {}): Promise<ScopeKeyRow | null> {
            const rows = await all(query, `SELECT ${KEY_COLUMNS} FROM scope_keys WHERE scope_type = $1 AND scope_id = $2 AND status = 'active'${lock ? ' FOR UPDATE' : ''}`, [scopeType, scopeId]);
            return rows[0] ? keyOf(rows[0]) : null;
        },
        async keyByKid(kid: string): Promise<ScopeKeyRow | null> {
            const rows = await all(query, `SELECT ${KEY_COLUMNS} FROM scope_keys WHERE kid = $1`, [kid]);
            return rows[0] ? keyOf(rows[0]) : null;
        },
        /** Every version of a scope's key, oldest first. */
        async versionsOf(scopeType: string, scopeId: string, { lock = false } = {}): Promise<ScopeKeyRow[]> {
            return (await all(query, `SELECT ${KEY_COLUMNS} FROM scope_keys WHERE scope_type = $1 AND scope_id = $2 ORDER BY version${lock ? ' FOR UPDATE' : ''}`, [scopeType, scopeId])).map(keyOf);
        },
        /** Store a version. False when that scope already has this version or an active one: the caller reads the winner. */
        async insertKey(k: NewScopeKey): Promise<boolean> {
            return (await count(query, 
                `INSERT INTO scope_keys (kid, scope_type, scope_id, version, org_id, escrow_wrap, escrow_enabled_by, escrow_enabled_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $6::text IS NULL THEN NULL ELSE NOW() END)
                 ON CONFLICT DO NOTHING`,
                [k.kid, k.scopeType, k.scopeId, k.version, k.orgId, k.escrowWrap, k.escrowEnabledBy],
            )) > 0;
        },
        async retireKey(kid: string): Promise<void> {
            await query(`UPDATE scope_keys SET status = 'retired', retired_at = NOW() WHERE kid = $1 AND status = 'active'`, [kid]);
        },
        /** Set or clear the wrap under the organisation's root key. `by` names who allowed it; a re-wrap leaves that as it is. */
        async setEscrowWrap(kid: string, wrap: string | null, by?: string | null): Promise<void> {
            if (wrap === null) {
                await query('UPDATE scope_keys SET escrow_wrap = NULL, escrow_enabled_by = NULL, escrow_enabled_at = NULL WHERE kid = $1', [kid]);
            } else if (by === undefined) {
                await query('UPDATE scope_keys SET escrow_wrap = $2 WHERE kid = $1', [kid, wrap]);
            } else {
                await query('UPDATE scope_keys SET escrow_wrap = $2, escrow_enabled_by = $3, escrow_enabled_at = NOW() WHERE kid = $1', [kid, wrap, by]);
            }
        },
        /** Every wrap an organisation's root key holds, locked for this transaction. */
        async escrowWrapsOfOrg(orgId: string): Promise<Array<{ kid: string; wrap: string }>> {
            return (await all(query, 'SELECT kid, escrow_wrap FROM scope_keys WHERE org_id = $1 AND escrow_wrap IS NOT NULL ORDER BY kid FOR UPDATE', [orgId]))
                .map((r) => ({ kid: String(r.kid), wrap: String(r.escrow_wrap) }));
        },
    };
}

/** The wraps of a key to its members. */
function grantOps(query: Query) {
    return {
        async grantOf(kid: string, userId: string): Promise<GrantRow | null> {
            const rows = await all(query, 'SELECT kid, user_id, wrap, user_kem_kid, status FROM scope_key_grants WHERE kid = $1 AND user_id = $2', [kid, userId]);
            return rows[0] ? grantOfRow(rows[0]) : null;
        },
        async grantsOf(kid: string): Promise<GrantRow[]> {
            return (await all(query, 'SELECT kid, user_id, wrap, user_kem_kid, status FROM scope_key_grants WHERE kid = $1 ORDER BY user_id', [kid])).map(grantOfRow);
        },
        /** Write a member's grant: active with a wrap, pending without one. An active grant is never turned back into a pending one. */
        async putGrant(g: NewGrant): Promise<void> {
            const status = g.wrap ? 'active' : 'pending';
            await query(
                `INSERT INTO scope_key_grants (kid, user_id, wrap, user_kem_kid, status) VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (kid, user_id) DO UPDATE SET wrap = EXCLUDED.wrap, user_kem_kid = EXCLUDED.user_kem_kid, status = EXCLUDED.status
                 WHERE EXCLUDED.status = 'active' OR scope_key_grants.status = 'pending'`,
                [g.kid, g.userId, g.wrap, g.userKemKid, status],
            );
        },
        /** Fulfil a grant that is still waiting. False when it was fulfilled or removed in the meantime. */
        async fulfilGrant(g: NewGrant & { wrap: string; userKemKid: string }): Promise<boolean> {
            return (await count(query, 
                `UPDATE scope_key_grants SET wrap = $3, user_kem_kid = $4, status = 'active' WHERE kid = $1 AND user_id = $2 AND status = 'pending'`,
                [g.kid, g.userId, g.wrap, g.userKemKid],
            )) > 0;
        },
        /** Remove a member's grants on every version of a scope's key. */
        async deleteGrantsOfMember(scopeType: string, scopeId: string, userId: string): Promise<number> {
            return count(query,
                'DELETE FROM scope_key_grants g USING scope_keys k WHERE k.kid = g.kid AND k.scope_type = $1 AND k.scope_id = $2 AND g.user_id = $3',
                [scopeType, scopeId, userId],
            );
        },
        /** A member's grants go back to waiting: the key pair they were wrapped to is gone. */
        async resetGrantsOfUser(userId: string): Promise<number> {
            return count(query, `UPDATE scope_key_grants SET wrap = NULL, user_kem_kid = NULL, status = 'pending' WHERE user_id = $1 AND status = 'active'`, [userId]);
        },
        /**
         * Grants that wait and that this member's session can fulfil: the member's own, where the organisation's root
         * key holds the scope key, and anyone's on a key this member holds.
         */
        async pendingGrantsFor(userId: string, limit: number): Promise<Array<{ kid: string; userId: string }>> {
            return (await all(query, 
                `SELECT g.kid, g.user_id FROM scope_key_grants g JOIN scope_keys k ON k.kid = g.kid
                  WHERE g.status = 'pending'
                    AND ((g.user_id = $1 AND k.escrow_wrap IS NOT NULL)
                      OR EXISTS (SELECT 1 FROM scope_key_grants mine WHERE mine.kid = g.kid AND mine.user_id = $1 AND mine.status = 'active'))
                  ORDER BY g.created_at, g.kid, g.user_id LIMIT $2`,
                [userId, limit],
            )).map((r) => ({ kid: String(r.kid), userId: String(r.user_id) }));
        },
    };
}

/** The members' key pairs. */
function kemOps(query: Query) {
    return {
        async activeKemKey(userId: string): Promise<KemKeyRow | null> {
            const rows = await all(query, `SELECT user_id, kid, public_key, private_wrap, status FROM user_kem_keys WHERE user_id = $1 AND status = 'active'`, [userId]);
            return rows[0] ? kemOf(rows[0]) : null;
        },
        async kemKey(userId: string, kid: string): Promise<KemKeyRow | null> {
            const rows = await all(query, 'SELECT user_id, kid, public_key, private_wrap, status FROM user_kem_keys WHERE user_id = $1 AND kid = $2', [userId, kid]);
            return rows[0] ? kemOf(rows[0]) : null;
        },
        /** Store a member's key pair. False when the member already has an active one: the caller reads the winner. */
        async insertKemKey(k: { userId: string; kid: string; publicKey: string; privateWrap: string }): Promise<boolean> {
            return (await count(query, 
                'INSERT INTO user_kem_keys (user_id, kid, public_key, private_wrap) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
                [k.userId, k.kid, k.publicKey, k.privateWrap],
            )) > 0;
        },
        async setKemPrivateWrap(userId: string, kid: string, privateWrap: string): Promise<void> {
            await query('UPDATE user_kem_keys SET private_wrap = $3 WHERE user_id = $1 AND kid = $2', [userId, kid, privateWrap]);
        },
        async retireKemKey(userId: string, kid: string): Promise<void> {
            await query(`UPDATE user_kem_keys SET status = 'retired' WHERE user_id = $1 AND kid = $2`, [userId, kid]);
        },
    };
}

/** Every read and write, on whatever runs the SQL: the pool, or one transaction's client. */
export function scopeKeyOps(query: Query) {
    return { ...keyOps(query), ...grantOps(query), ...kemOps(query) };
}

export type ScopeKeyOps = ReturnType<typeof scopeKeyOps>;
export interface ScopeKeyStore extends ScopeKeyOps {
    /** Run `fn` in one transaction: every write of it lands, or none. */
    tx: <T>(fn: (ops: ScopeKeyOps) => Promise<T>) => Promise<T>;
    /** Projects that have no stored key yet and whose organisation already has a root key, by id, after `afterId`. */
    projectsWithoutKey: (afterId: string, limit: number, sentinelOrgId: string, rootKeyConfigPrefix: string) => Promise<Array<{ id: string; organizationId: string }>>;
    projectOrg: (projectId: string) => Promise<{ organizationId: string } | null>;
}

export function makeScopeKeyStore({ db = nodeRequire('../db.js') as Db, ready = async () => {} }: { db?: Db; ready?: () => Promise<unknown> } = {}): ScopeKeyStore {
    const pooled: Query = async (sql, params) => {
        await ready();
        if (/^\s*SELECT/i.test(sql)) return { rows: await db.getAll(sql, params) };
        const res = await db.run(sql, params);
        return { rows: [], rowCount: res?.rowCount ?? 0 };
    };
    return {
        ...scopeKeyOps(pooled),
        async tx(fn) {
            await ready();
            return db.withTransaction((client) => fn(scopeKeyOps((sql, params) => client.query(sql, params))));
        },
        async projectsWithoutKey(afterId, limit, sentinelOrgId, rootKeyConfigPrefix) {
            await ready();
            const present = await db.getAll(`SELECT to_regclass('projects') IS NOT NULL AND to_regclass('organizations') IS NOT NULL AND to_regclass('config') IS NOT NULL AS present`);
            if (present[0]?.present !== true) return [];
            const rows = await db.getAll(
                `SELECT p.id, p.organization_id FROM projects p
                  WHERE p.id > $1
                    AND NOT EXISTS (SELECT 1 FROM scope_keys k WHERE k.scope_type = 'p' AND k.scope_id = p.id)
                    AND (EXISTS (SELECT 1 FROM organizations o WHERE o.id = COALESCE(NULLIF(TRIM(p.organization_id), ''), $3) AND o."org_root_key" IS NOT NULL)
                      OR EXISTS (SELECT 1 FROM config c WHERE c.key = $4 || COALESCE(NULLIF(TRIM(p.organization_id), ''), $3)))
                  ORDER BY p.id LIMIT $2`,
                [afterId, limit, sentinelOrgId, rootKeyConfigPrefix],
            );
            return rows.map((r) => ({ id: String(r.id), organizationId: String(r.organization_id ?? '') }));
        },
        async projectOrg(projectId) {
            await ready();
            const present = await db.getAll(`SELECT to_regclass('projects') IS NOT NULL AS present`);
            if (present[0]?.present !== true) return null;
            const rows = await db.getAll('SELECT organization_id FROM projects WHERE id = $1', [projectId]);
            return rows[0] ? { organizationId: String(rows[0].organization_id ?? '') } : null;
        },
    };
}

type StoreInit = { makeStoreInit: (tag: string, fn: () => Promise<void>) => () => Promise<void> };

/** The schema init (ledgered, memoised); storeModules.js starts it at boot. */
export const initDB: () => Promise<void> = (nodeRequire('./lib/storeInit.js') as StoreInit).makeStoreInit('ScopeKeyStore', async () => {
    const db = nodeRequire('../db.js') as { exec: (sql: string) => Promise<unknown> };
    for (const sql of SCOPE_KEYS_DDL) await db.exec(sql);
});

let defaultStore: ScopeKeyStore | null = null;

/** The store on the server's pool. */
export function scopeKeyStore(): ScopeKeyStore {
    if (!defaultStore) defaultStore = makeScopeKeyStore({ ready: initDB });
    return defaultStore;
}
