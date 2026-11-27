import { createRequire } from 'node:module';

interface DirectoryName {
    id: string;
    name: string;
}

const nodeRequire = createRequire(import.meta.url);
const { initDB } = nodeRequire('./schema') as typeof import('./schema.js');
const { getAll } = nodeRequire('../../db') as {
    getAll: (sql: string, params: unknown[]) => Promise<DirectoryName[]>;
};

/** Search the names a project invite picker can display, before limiting its results. */
export async function searchOrgDirectoryNames(organizationId: string, query: string, limit: number): Promise<DirectoryName[]> {
    if (!organizationId) return [];
    await initDB();
    return getAll(`
        WITH directory AS (
            SELECT id, COALESCE(NULLIF(TRIM("displayName"), ''), NULLIF(username, ''), id) AS label
            FROM users WHERE "organizationId" = $1 AND COALESCE(status, 'active') = 'active'
        ), names AS (
            SELECT id, CASE WHEN STRPOS(label, '@') > 0 THEN id ELSE label END AS name FROM directory
        )
        SELECT id, name FROM names WHERE STRPOS(LOWER(name), LOWER($2)) > 0
        ORDER BY name, id LIMIT $3
    `, [organizationId, query, limit]);
}

/**
 * The active members of one organisation among `ids`, with the name a picker
 * shows (never an e-mail address: a name that is one becomes the id, as above).
 * Ids outside the organisation, unknown or inactive, are left out.
 */
export async function directoryNamesByIds(organizationId: string, ids: readonly string[]): Promise<DirectoryName[]> {
    const list = [...new Set((ids || []).map(String).filter(Boolean))];
    if (!organizationId || !list.length) return [];
    await initDB();
    return getAll(`
        WITH directory AS (
            SELECT id, COALESCE(NULLIF(TRIM("displayName"), ''), NULLIF(username, ''), id) AS label
            FROM users WHERE "organizationId" = $1 AND COALESCE(status, 'active') = 'active' AND id = ANY($2::text[])
        )
        SELECT id, CASE WHEN STRPOS(label, '@') > 0 THEN id ELSE label END AS name FROM directory ORDER BY name, id
    `, [organizationId, list]);
}

/**
 * The ids of active members of one organisation who match a Microsoft identity:
 * first their Entra object id (`objectIds`), then their account e-mail
 * (`emails`, compared case-insensitively). Nobody outside the organisation.
 */
export async function findOrgMembersByIdentity(
    organizationId: string,
    { objectIds = [], emails = [] }: { objectIds?: readonly string[]; emails?: readonly string[] },
): Promise<string[]> {
    const oids = [...new Set(objectIds.map((v) => String(v).trim().toLowerCase()).filter(Boolean))];
    const mails = [...new Set(emails.map((v) => String(v).trim().toLowerCase()).filter(Boolean))];
    if (!organizationId || (!oids.length && !mails.length)) return [];
    await initDB();
    const rows = await getAll(`
        SELECT id, id AS name FROM users
         WHERE "organizationId" = $1 AND COALESCE(status, 'active') = 'active'
           AND (LOWER("azureUserId") = ANY($2::text[]) OR LOWER(email) = ANY($3::text[]))
         ORDER BY id
    `, [organizationId, oids, mails]);
    return rows.map((r) => String(r.id));
}
