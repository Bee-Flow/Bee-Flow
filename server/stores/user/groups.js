// @typecheck
// Groups — org group CRUD, Azure AD lookups, and the default-groups seed.

const { run, getOne, getAll } = require('../../db');
const { initDB } = require('./schema');
const { dynamicUpdate, parseJSON, grantIds } = require('./shared');
const log = require('../../telemetry/log');
const { isMissingTable } = require('../../utils/isMissingTable');
const { toImageLimits } = require('../../core/entitlements/imageLimit.mts');

// ── Groups ─────────────────────────────
// Membership fan-out (e.g. approval notifications) has no use for a person's
// profile. Keep the two columns needed for the defensive JSON parsing in JS.
async function getActiveGroupMemberships() {
    await initDB();
    return getAll(`SELECT id, groups FROM users WHERE (status IS NULL OR status IN ('', 'active'))
        AND groups IS NOT NULL AND groups <> '[]' AND groups <> '' ORDER BY id`);
}

/**
 * @param {{accessIds?: unknown, integrationGroupIds?: unknown}} [options]
 * Project grants or integration restrictions for the current memberships.
 * An empty selection must never fall through to a directory read.
 */
async function getAllGroups(options = {}) {
    await initDB();
    if (options && 'integrationGroupIds' in options) {
        const ids = grantIds(options.integrationGroupIds);
        if (!ids.length) return [];
        const rows = await getAll(
            'SELECT id, disabled_integrations FROM groups WHERE id = ANY($1::text[])', [ids]);
        return rows.map(g => ({ id: g.id, disabled_integrations: parseJSON(g.disabled_integrations, []) }));
    }
    if (options && 'accessIds' in options) {
        const ids = grantIds(options.accessIds);
        if (!ids.length) return [];
        const grants = await getAll(
            `SELECT id, "organizationId", "orgRole", permissions, roles, granted_capabilities
               FROM groups WHERE id = ANY($1::text[])`, [ids]);
        return grants.map(g => ({
            ...g,
            permissions: parseJSON(g.permissions, []),
            roles: parseJSON(g.roles, []),
            granted_capabilities: parseJSON(g.granted_capabilities, []),
        }));
    }
    const rows = await getAll('SELECT * FROM groups');
    return rows.map(g => ({
        ...g,
        permissions: parseJSON(g.permissions, []),
        roles: parseJSON(g.roles, []),
        allowedAgentTypes: parseJSON(g.allowedAgentTypes, []),
        allowedTiers: parseJSON(g.allowedTiers, []),
        disabled_integrations: parseJSON(g.disabled_integrations, []),
        granted_capabilities: parseJSON(g.granted_capabilities, []),
        perUserCostLimit: g.per_user_cost_limit ?? null,
        perUserImageLimits: toImageLimits(g.per_user_image_limits),
    }));
}

/**
 * One group by id — the targeted read `getAllGroups()` was standing in for.
 *
 * Callers that need a single group (the "Test as \u00b7 group X" simulation in
 * the agent editor) were otherwise pulling every group in the installation and
 * filtering in JS. Returns null when there is no such row; JSON columns are
 * parsed exactly as `getAllGroups` parses them so the two can never disagree
 * about a group's shape.
 */
async function getGroup(groupId) {
    await initDB();
    if (typeof groupId !== 'string' || !groupId) return null;
    const g = await getOne('SELECT * FROM groups WHERE id = $1', [groupId]);
    if (!g) return null;
    return {
        ...g,
        permissions: parseJSON(g.permissions, []),
        roles: parseJSON(g.roles, []),
        allowedAgentTypes: parseJSON(g.allowedAgentTypes, []),
        allowedTiers: parseJSON(g.allowedTiers, []),
        disabled_integrations: parseJSON(g.disabled_integrations, []),
        granted_capabilities: parseJSON(g.granted_capabilities, []),
        perUserCostLimit: g.per_user_cost_limit ?? null,
        perUserImageLimits: toImageLimits(g.per_user_image_limits),
    };
}

/**
 * What the self-hosted monthly AI budget needs for one user: their own limit
 * and the per-member limit of every group they belong to (groups without a
 * limit are left out). `core/entitlements/costLimit.mts` picks the winner.
 * @param {string} userId
 * @returns {Promise<{ userLimit: number | null, groupLimits: number[] }>}
 */
async function getCostLimitInputs(userId) {
    await initDB();
    const u = await getOne('SELECT monthly_cost_limit, groups FROM users WHERE id = $1', [userId]);
    if (!u) return { userLimit: null, groupLimits: [] };
    /** @type {string[]} */
    const groupIds = parseJSON(u.groups, []);
    let groupLimits = [];
    if (Array.isArray(groupIds) && groupIds.length > 0) {
        const rows = await getAll('SELECT per_user_cost_limit FROM groups WHERE id = ANY($1) AND per_user_cost_limit IS NOT NULL', [groupIds]);
        groupLimits = rows.map(r => Number(r.per_user_cost_limit));
    }
    return { userLimit: u.monthly_cost_limit ?? null, groupLimits };
}

/**
 * What the image limits need for one user: their own limits, the per-member
 * limits of every group they belong to and the default of their organisation,
 * each as stored (JSON text or null). `core/entitlements/imageLimit.mts`
 * resolves them per window.
 * @param {string} userId
 * @returns {Promise<{ userLimits: string | null, groupLimits: string[], orgLimits: string | null }>}
 */
async function getImageLimitInputs(userId) {
    await initDB();
    const u = await getOne('SELECT image_limits, groups, "organizationId" FROM users WHERE id = $1', [userId]);
    if (!u) return { userLimits: null, groupLimits: [], orgLimits: null };
    /** @type {string[]} */
    const groupIds = parseJSON(u.groups, []);
    /** @type {string[]} */
    let groupLimits = [];
    if (Array.isArray(groupIds) && groupIds.length > 0) {
        const rows = await getAll('SELECT per_user_image_limits FROM groups WHERE id = ANY($1) AND per_user_image_limits IS NOT NULL', [groupIds]);
        groupLimits = rows.map(r => r.per_user_image_limits);
    }
    const org = u.organizationId
        ? await getOne('SELECT image_limits FROM organizations WHERE id = $1', [u.organizationId])
        : null;
    return { userLimits: u.image_limits ?? null, groupLimits, orgLimits: org?.image_limits ?? null };
}

async function createGroup(groupData) {
    await initDB();
    const { id, organizationId, name, description, permissions, roles, allowedAgentTypes, azureGroupId, azureTenantId, source, lastSyncedAt, orgRole, perUserCostLimit } = groupData;
    const ex = await getOne('SELECT id FROM groups WHERE id = $1', [id]);
    if (ex) return false;
    try {
        // Default groups to orgRole='member' so freshly-mirrored groups
        // immediately have a sensible role baseline. The legacy default of
        // '' meant org-admins had to manually pick a role for every synced
        // group before users in those groups could do anything.
        await run('INSERT INTO groups (id, "organizationId", name, description, permissions, roles, "userCount", "allowedAgentTypes", "azureGroupId", "source", "lastSyncedAt", "orgRole", "azureTenantId", "per_user_cost_limit") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
            [id, organizationId || null, name, description || '', JSON.stringify(permissions || []), JSON.stringify(roles || []), 0, JSON.stringify(allowedAgentTypes || []), azureGroupId || null, source || 'manual', lastSyncedAt || null, orgRole || 'member', azureTenantId || null, perUserCostLimit ?? null]);
        // The per-member image limits ride along as their own statement: null stays NULL.
        if (groupData.perUserImageLimits) {
            await run('UPDATE groups SET per_user_image_limits = $1 WHERE id = $2', [JSON.stringify(groupData.perUserImageLimits), id]);
        }
        return true;
    } catch (e) { log.error(e); return false; }
}

async function updateGroup(groupId, updates) {
    await initDB();
    const ex = await getOne('SELECT id FROM groups WHERE id = $1', [groupId]);
    if (!ex) return false;
    const colMap = { name: 'name', description: 'description', azureGroupId: 'azureGroupId', azureTenantId: 'azureTenantId', source: 'source', lastSyncedAt: 'lastSyncedAt', orgRole: 'orgRole', perUserCostLimit: 'per_user_cost_limit' };
    const updateMap = {};
    for (const k of Object.keys(colMap)) { if (updates[k] !== undefined) updateMap[k] = updates[k]; }
    if (updates.organizationId !== undefined) updateMap.organizationId = updates.organizationId;
    if (updates.permissions !== undefined) updateMap.permissions = JSON.stringify(updates.permissions);
    if (updates.roles !== undefined) updateMap.roles = JSON.stringify(updates.roles);
    if (updates.allowedAgentTypes !== undefined) updateMap.allowedAgentTypes = JSON.stringify(updates.allowedAgentTypes);
    if (updates.allowedTiers !== undefined) updateMap.allowedTiers = JSON.stringify(updates.allowedTiers);
    if (updates.disabledIntegrations !== undefined) updateMap.disabledIntegrations = JSON.stringify(updates.disabledIntegrations);
    if (updates.perUserImageLimits !== undefined) updateMap.perUserImageLimits = updates.perUserImageLimits === null ? null : JSON.stringify(updates.perUserImageLimits);
    if (updates.grantedCapabilities !== undefined) updateMap.grantedCapabilities = JSON.stringify(updates.grantedCapabilities);
    const fullColMap = { ...colMap, organizationId: 'organizationId', permissions: 'permissions', roles: 'roles', allowedAgentTypes: 'allowedAgentTypes', allowedTiers: 'allowedTiers', disabledIntegrations: 'disabled_integrations', grantedCapabilities: 'granted_capabilities', perUserCostLimit: 'per_user_cost_limit', perUserImageLimits: 'per_user_image_limits' };
    try {
        const q = dynamicUpdate('groups', groupId, updateMap, fullColMap);
        if (q) await run(q.sql, q.params);
        return true;
    } catch (e) { log.error(e); return false; }
}

// stepwise: every step is idempotent and the group row goes last, so deleting again finishes a failed delete; revokeGroupShares writes through its own store
async function deleteGroup(groupId) {
    await initDB();

    // Phase 7b: Replace 3 full-table-scan + JS loops with targeted SQL UPDATEs.
    //
    // Old approach: SELECT * FROM table → JS loop → N individual UPDATE round-trips
    // New approach: single UPDATE per table using chained REPLACE on the JSON text.
    //
    // Four REPLACE passes handle all comma-adjacency edge cases:
    //   ["a","b","c"] → delete "b" → "a","c" → ["a","c"]   (middle: fix ,,)
    //   ["a","b"]     → delete "a" → ,"b"    → ["b"]        (first: fix [,)
    //   ["a","b"]     → delete "b" → "a",    → ["a"]        (last: fix ,])
    //   ["a"]         → delete "a" → ""      → []           (only: ,] + [, both clean)

    const entry = `"${groupId}"`;       // e.g. "admins"
    const like  = `%"${groupId}"%`;     // LIKE filter — only update rows that contain it

    const replaceChain = (col) => `REPLACE(REPLACE(REPLACE(REPLACE(${col}, $1, ''), ',,', ','), ',]', ']'), '[,', '[')`;

    // Remove groupId from users.groups
    await run(`UPDATE users SET groups = ${replaceChain('groups')} WHERE groups LIKE $2`, [entry, like]);

    // Remove groupId from agents.shared_groups
    await run(`UPDATE agents SET shared_groups = ${replaceChain('shared_groups')} WHERE shared_groups LIKE $2`, [entry, like]);

    // Remove groupId from organizations.defaultGroups
    await run(`UPDATE organizations SET "defaultGroups" = ${replaceChain('"defaultGroups"')} WHERE "defaultGroups" LIKE $2`, [entry, like]);

    // Drop project shares targeting this group.
    //
    // project_shares.shared_with_id has no FK, so these rows outlive the group.
    // Group ids are CALLER-SUPPLIED, not generated, so recreating a group with a
    // previously-used id would silently re-grant its new members access to every
    // project the old group could see. (The org-delete path claims "group shares
    // targeting this org's groups are wiped by the groups DELETE above" — that
    // comment was wrong; the DELETE cascades nothing here.)
    try {
        await run(`DELETE FROM project_shares WHERE shared_with_type = 'group' AND shared_with_id = $1`, [groupId]);
    } catch (e) { if (!isMissingTable(e)) throw e; /* table may not exist yet on a fresh install */ }

    // Caller-supplied group ids must not re-grant old document shares if reused.
    await require('../lib/groupShareRevoke').revokeGroupShares(groupId);
    const { rowCount } = await run('DELETE FROM groups WHERE id = $1', [groupId]);
    return rowCount > 0;
}

// ── Azure AD Lookup Helpers ─────────────────────────────
async function getGroupByAzureId(azureGroupId, azureTenantId, organizationId) {
    if (!azureTenantId || !organizationId) return null;
    await initDB();
    return await getOne('SELECT * FROM groups WHERE LOWER("azureGroupId")=LOWER($1) AND LOWER("azureTenantId")=LOWER($2) AND "organizationId"=$3', [azureGroupId, azureTenantId, organizationId]);
}

async function getUserByAzureId(azureUserId, azureTenantId) {
    if (!azureTenantId) return null;
    await initDB();
    const row = await getOne('SELECT * FROM users WHERE LOWER("azureUserId")=LOWER($1) AND LOWER("azureTenantId")=LOWER($2)', [azureUserId, azureTenantId]);
    return row ? { ...row, groups: parseJSON(row.groups, []) } : null;
}

async function initDefaultGroups() {
    await initDB();
    if (!(await getOne('SELECT id FROM groups WHERE id = $1', ['admins']))) await createGroup({ id: 'admins', name: 'Administrators', description: 'Full system access', permissions: ['all'] });
    if (!(await getOne('SELECT id FROM groups WHERE id = $1', ['users']))) await createGroup({ id: 'users', name: 'Users', description: 'Standard user access', permissions: ['read', 'chat'] });
}
initDefaultGroups().catch(err => log.error('[UserStore] initDefaultGroups error:', err.message));

module.exports = {
    getAllGroups, getGroup, getActiveGroupMemberships, getCostLimitInputs, getImageLimitInputs, createGroup, updateGroup, deleteGroup, getGroupByAzureId, getUserByAzureId,
};
