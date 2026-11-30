/**
 * The administrator a member can ask about something only an administrator can
 * set up (Meetings: connecting the organisation's calendar). Only the name an
 * organisation already shows to its own members: the display name, else the
 * first and last name, else the username. Never an e-mail address.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { getAll } = nodeRequire('../../db') as { getAll: (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>> };
const { initDB } = nodeRequire('./schema') as { initDB: () => Promise<void> };

function nameOf(row: Record<string, unknown>): string | null {
    const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const full = [text(row.firstName), text(row.lastName)].filter(Boolean).join(' ');
    return text(row.displayName) || full || text(row.username) || null;
}

/** The name of one active administrator of `orgId` (the longest-standing first), or null. */
export async function orgAdminDisplayName(orgId: string | null | undefined): Promise<string | null> {
    if (!orgId) return null;
    await initDB();
    const rows = await getAll(
        `SELECT "displayName", "firstName", "lastName", username FROM users
          WHERE "organizationId" = $1
            AND "orgRole" IN ('org_admin', 'admin')
            AND COALESCE(status, 'active') = 'active'
          ORDER BY "createdAt" ASC NULLS LAST, id ASC
          LIMIT 5`,
        [orgId],
    );
    for (const row of rows) {
        const name = nameOf(row);
        if (name) return name;
    }
    return null;
}
