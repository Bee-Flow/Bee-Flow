// @typecheck strict
/** Organisation and group assignments for both kinds of MCP server. */
const { HttpError } = require('../../http/errors');
const deps = require('./deps');
const userStore = () => deps.userStore();

/**
 * @typedef {Awaited<ReturnType<typeof import('../../../stores/userStore').getAllGroups>>[number]} OrgGroup
 * @typedef {{ mode?: string, groupIds?: string[] } | null | undefined} AccessInput
 */

/** @param {string} orgId */
async function orgGroups(orgId) {
    const all = await userStore().getAllGroups();
    return (all || []).filter(g => g && g.organizationId === orgId);
}

/**
 * @param {string} capId
 * @param {string[]} orgList
 * @param {OrgGroup[]} groups
 */
function readAccess(capId, orgList, groups) {
    const groupIds = groups
        .filter(g => Array.isArray(g.granted_capabilities) && g.granted_capabilities.includes(capId))
        .map(g => g.id);
    if (orgList.includes(capId)) return { mode: 'everyone', groupIds };
    return { mode: groupIds.length ? 'groups' : 'nobody', groupIds };
}

/**
 * Refuse an access choice naming no group, or a group outside this org.
 * @param {OrgGroup[]} groups
 * @param {AccessInput} access
 */
function checkAccess(groups, access) {
    const mode = access?.mode === 'groups' ? 'groups' : 'everyone';
    const chosen = new Set(mode === 'groups' ? (access?.groupIds || []) : []);
    if (mode === 'groups') {
        if (chosen.size === 0) throw new HttpError(400, 'groups_required', 'Pick at least one group, or give everyone access.');
        const known = new Set(groups.map(g => g.id));
        for (const id of chosen) {
            if (!known.has(id)) throw new HttpError(400, 'unknown_group', 'One of the groups is not part of your organisation.');
        }
    }
    return { mode, chosen };
}

/**
 * @param {string} orgId
 * @param {string} capId
 * @param {AccessInput} access
 */
async function applyAccess(orgId, capId, access) {
    const us = userStore();
    const groups = await orgGroups(orgId);
    const { mode, chosen } = checkAccess(groups, access);

    const orgList = await us.getOrgEnabledIntegrations(orgId);
    const hasOrg = orgList.includes(capId);
    if (mode === 'everyone' && !hasOrg) await us.setOrgEnabledIntegrations(orgId, [...orgList, capId]);
    if (mode === 'groups' && hasOrg) await us.setOrgEnabledIntegrations(orgId, orgList.filter((/** @type {string} */ x) => x !== capId));

    for (const g of groups) {
        const current = Array.isArray(g.granted_capabilities) ? g.granted_capabilities : [];
        const has = current.includes(capId);
        const want = chosen.has(g.id);
        if (has === want) continue;
        await us.updateGroup(g.id, { grantedCapabilities: want ? [...current, capId] : current.filter((/** @type {string} */ x) => x !== capId) });
    }
    return { mode, groupIds: [...chosen] };
}

/**
 * Remove `capId` from the org list and every org group (uninstall).
 * @param {string} orgId
 * @param {string} capId
 */
async function revokeAccess(orgId, capId) {
    const us = userStore();
    const orgList = await us.getOrgEnabledIntegrations(orgId);
    if (orgList.includes(capId)) await us.setOrgEnabledIntegrations(orgId, orgList.filter((/** @type {string} */ x) => x !== capId));
    for (const g of await orgGroups(orgId)) {
        const current = Array.isArray(g.granted_capabilities) ? g.granted_capabilities : [];
        if (current.includes(capId)) await us.updateGroup(g.id, { grantedCapabilities: current.filter((/** @type {string} */ x) => x !== capId) });
    }
}

module.exports = { orgGroups, readAccess, checkAccess, applyAccess, revokeAccess };
