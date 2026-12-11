/**
 * The member keys a root key rotation (./orgEscrow.js `rotateOrgRootKey`) rewraps: every escrowed DEK of an account
 * in the organisation, and of an account with no organisation of its own that belongs through a group (such a member
 * acts in the group's organisation, so its escrow may be wrapped under that root key).
 *
 * Runs inside the rotation's transaction, on its client, and locks the rows it reads. A member of the organisation
 * whose DEK does not open stops the rotation (counted in `skipped`); a group-only member whose DEK was wrapped by
 * another organisation is not this rotation's to touch and is left as it is.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { fallback } = nodeRequire('../utils/bestEffort.js') as { fallback: <T>(label: string, err: unknown, value: T) => T };

interface Client { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }
interface Envelope { iv: string; authTag: string; data: string }
export interface MemberCrypto {
    unwrapDEK: (envelope: Envelope, key: Buffer, aad: string) => Buffer | null;
    wrapDEK: (dek: Buffer, key: Buffer, aad: string) => unknown;
    dekAad: (orgId: string, userId: string) => string;
    secureClear: (buf: Buffer) => void;
}

function groupsOf(value: unknown): unknown[] {
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string' || !value) return [];
    try {
        const parsed = JSON.parse(value) as unknown;
        return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
        return fallback('auth/orgRootMembers:groups', err, []);
    }
}

async function groupOnlyMembers(client: Client, orgId: string): Promise<Array<{ id: string; orgWrappedDEK: string }>> {
    const present = (await client.query("SELECT to_regclass('groups') IS NOT NULL AS present")).rows[0];
    if (present?.present !== true) return [];
    const ids = new Set((await client.query('SELECT id FROM groups WHERE "organizationId" = $1', [orgId])).rows.map((g) => String(g.id)));
    if (ids.size === 0) return [];
    const { rows } = await client.query(
        `SELECT id, "orgWrappedDEK", groups FROM users WHERE COALESCE("organizationId", '') = '' AND "orgWrappedDEK" IS NOT NULL FOR UPDATE`);
    return rows
        .filter((u) => groupsOf(u.groups).some((gid) => ids.has(String(gid))))
        .map((u) => ({ id: String(u.id), orgWrappedDEK: String(u.orgWrappedDEK) }));
}

/** Rewrap every member DEK from `oldOrk` to `newOrk`: the new wraps to write, and how many of the org's own did not open. */
export async function rewrapMemberDeks(client: Client, orgId: string, oldOrk: Buffer, newOrk: Buffer, c: MemberCrypto): Promise<{ rewrapped: Array<[string, string]>; skipped: number }> {
    const { rows: own } = await client.query(
        'SELECT id, "orgWrappedDEK" FROM users WHERE "organizationId" = $1 AND "orgWrappedDEK" IS NOT NULL FOR UPDATE', [orgId]);
    const members = [
        ...own.map((m) => ({ id: String(m.id), orgWrappedDEK: String(m.orgWrappedDEK), viaGroup: false })),
        ...(await groupOnlyMembers(client, orgId)).map((m) => ({ ...m, viaGroup: true })),
    ];
    const rewrapped: Array<[string, string]> = [];
    let skipped = 0;
    for (const m of members) {
        let dek: Buffer | null = null;
        try {
            dek = c.unwrapDEK(JSON.parse(m.orgWrappedDEK) as Envelope, oldOrk, c.dekAad(orgId, m.id));
        } catch (err) {
            dek = fallback('auth/orgRootMembers:unwrap', err, null);
        }
        if (!dek) {
            if (!m.viaGroup) skipped += 1;
            continue;
        }
        rewrapped.push([m.id, JSON.stringify(c.wrapDEK(dek, newOrk, c.dekAad(orgId, m.id)))]);
        c.secureClear(dek);
    }
    return { rewrapped, skipped };
}
