/**
 * A member's escrowed content key (users."orgWrappedDEK", auth/orgEscrow.js) is wrapped under the root key of the
 * organisation they act in, bound to that organisation and to them. When that organisation changes (leaving it,
 * moving to another, or the groups that made a member without a home organisation belong to one), the key is wrapped
 * again for the new one, in the same UPDATE that moves them (stores/user/users.js `updateUser`). Without it every
 * keyless reader (a 3am job, an admin reset) would look under the new organisation, find nothing that opens, and
 * the member's history would be unreadable.
 *
 * The organisation a member acts in is auth/orgScope.js's `orgId`: the account's own, else the first organisation of
 * its groups, else none (the sentinel of auth/orgEscrow.js).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

interface Escrow {
    unwrapUserDek: (stored: string, orgId: string | null, userId: string) => Promise<Buffer | null>;
    wrapUserDek: (dek: Buffer, orgId: string | null, userId: string) => Promise<string>;
}
interface UserShape { id: string; organizationId?: string | null; groups?: unknown; orgWrappedDEK?: unknown }
type Group = { id: string; organizationId?: string | null };

function groupIdsOf(groups: unknown): string[] {
    if (Array.isArray(groups)) return groups.map(String);
    if (typeof groups !== 'string' || !groups) return [];
    try {
        const parsed = JSON.parse(groups) as unknown;
        return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch (err) {
        return (nodeRequire('../utils/bestEffort.js') as { fallback: <T>(l: string, e: unknown, v: T) => T }).fallback('auth/escrowDekMove:groups', err, []);
    }
}

/** The organisation an account with these fields acts in ('' for none), as auth/orgScope.js decides it. */
export async function actingOrgOf(user: { organizationId?: string | null; groups?: unknown }, allGroups?: Group[]): Promise<string> {
    if (user.organizationId) return user.organizationId;
    const ids = groupIdsOf(user.groups);
    if (ids.length === 0) return '';
    const groups = allGroups ?? ((await (nodeRequire('../stores/userStore.js') as { getAllGroups: () => Promise<Group[]> }).getAllGroups()) || []);
    for (const id of ids) {
        const org = groups.find((g) => g?.id === id)?.organizationId;
        if (org) return org;
    }
    return '';
}

/**
 * The escrowed key wrapped for the organisation `next` puts the account in, or undefined when nothing changes (no
 * escrowed key, or the same organisation). A key that opens under none of the organisations it may have been wrapped
 * for is left as it is and logged: refusing the move would not make it open again.
 */
export async function rewrapForMove(existing: UserShape, next: { organizationId?: string | null; groups?: unknown }): Promise<string | undefined> {
    const stored = typeof existing.orgWrappedDEK === 'string' ? existing.orgWrappedDEK : existing.orgWrappedDEK ? JSON.stringify(existing.orgWrappedDEK) : '';
    if (!stored) return undefined;
    const allGroups = (await (nodeRequire('../stores/userStore.js') as { getAllGroups: () => Promise<Group[]> }).getAllGroups()) || [];
    const from = await actingOrgOf(existing, allGroups);
    const to = await actingOrgOf({
        organizationId: next.organizationId !== undefined ? next.organizationId : existing.organizationId,
        groups: next.groups !== undefined ? next.groups : existing.groups,
    }, allGroups);
    if (from === to) return undefined;

    const escrow = nodeRequire('./orgEscrow.js') as Escrow;
    let dek: Buffer | null = null;
    for (const candidate of new Set([from, existing.organizationId || '', ''])) {
        dek = await escrow.unwrapUserDek(stored, candidate || null, existing.id);
        if (dek) break;
    }
    if (!dek) {
        (nodeRequire('../telemetry/log.js') as { error: (m: string) => void }).error(`[OrgEscrow] the escrowed key of user ${existing.id} does not open; it was left as it is on a move between organisations`);
        return undefined;
    }
    try {
        return await escrow.wrapUserDek(dek, to || null, existing.id);
    } finally {
        dek.fill(0);
    }
}
