/**
 * Mirror Nextcloud users + groups into Bee Flow.
 *
 * Two trigger paths share the same apply* helpers:
 *
 *   1. Webhook (real-time) — server/routes/webhooks/ncEvents.js. The Bee
 *      Flow ExApp connector subscribes to OCP\User and OCP\Group events
 *      via NC's AppAPI events_listener and forwards each fire here.
 *
 *   2. Periodic backstop — server/services/ncSyncBackstop.js. Catches gaps
 *      from missed webhooks (NC restart, event listener drift) by doing
 *      a full diff every 6 hours.
 *
 * Sync mode per org (organizations.nc_sync_mode):
 *   - 'mirror_all'        Every NC user gets a Bee Flow account on creation.
 * Synchronisation starts once the sync mode is chosen: ./ncSyncStart.mts.
 *   - 'selective_groups'  Only users in nc_sync_groups[] are mirrored.
 *   - 'manual'            No auto-sync. Org-admin invites users one by one.
 *
 * Excluded groups (nc_sync_excluded_groups[]) opt members out of mirroring
 * regardless of mode. New-user default status (nc_new_user_default_status)
 * controls whether mirrored users land 'active' or 'pending' for admin
 * approval — set to 'pending' for high-trust enterprise orgs.
 *
 * An account that is disabled in Nextcloud counts as gone, and a guest gets no
 * new account unless nc_sync_groups[] names the guests group: ./ncAccountState.mts.
 */
// @typecheck strict
const userStore = require('../stores/userStore');
const configStore = require('../stores/configStore');
const { signedConnectorHeaders } = require('../auth/connector/ncSigning');
const { nextcloudFetch } = require('../utils/nextcloudTarget');
const orgHealth = require('./orgHealth');
const log = require('../telemetry/log');
const { fallback } = require('../utils/bestEffort');

const { summarizeSyncError, classifySyncFailure, NC_SYNC_FAILED, APP_REMOVED, KEY_DIVERGENCE } = require('./ncSyncFailure');
const { resolveNcUserId } = require('../utils/ncUserId.mts');
const { fetchAccountState, fetchDisabledUids, shouldMirrorUser, skipsNewGuest, isActiveStatus, sameGroups, firstSighting, ADMIN_RIGHTS_MISSING, groupsAfterSync: mergedGroups } = require('./ncAccountState.mts');
const { syncModeChosen, fullSyncHold, SKIP_NOT_CHOSEN } = require('./ncSyncStart.mts');

/**
 * The organisation fields this module reads (an organizations row).
 * @typedef {{ id?: string, connector_callback_url?: string, nc_admin_uid?: string, ncAdminUid?: string,
 *   nc_sync_mode?: string, ncSyncExcludedGroups?: string[], ncSyncGroups?: string[],
 *   nc_new_user_default_status?: string, [key: string]: unknown }} NcOrg
 */
/** @typedef {{ email?: string, displayname?: string, displayName?: string, backend?: string }} NcUserData */
/** @typedef {import('./ncAccountState.mts').AccountState} AccountState */

// Service-level call to the connector's NC reverse proxy. Used to fetch
// NC user / group metadata when mirroring. Mirrors the HMAC scheme in
// nextcloudClient.resolveConnectorAuth.
/**
 * @param {{ id?: string, connector_callback_url?: string, nc_admin_uid?: string, ncAdminUid?: string, [key: string]: unknown }} org
 * @param {string} ncPath
 * @param {string} [ncUid]
 * @returns {Promise<{ ocs?: { data?: { groups?: string[], [key: string]: unknown } } }>}
 */
async function ncProxyFetch(org, ncPath, ncUid = '') {
    const callbackUrl = org?.connector_callback_url;
    if (!callbackUrl) throw new Error(`Org ${org?.id} has no connector_callback_url`);
    const tenantKey = await configStore.getSecret(`connector_tenant_key_${org.id}`);
    if (!tenantKey) throw new Error(`Org ${org.id} has no tenant key`);
    // The uid here becomes AppAPI impersonation at the connector: whoever it
    // names, Nextcloud answers as. Every caller in this module is
    // service-level (no user input reaches it), but an allow-list makes that
    // a property of the code rather than of the current call sites — a future
    // caller cannot turn a mirrored NC username into "read anyone's data".
    const allowedUid = _assertImpersonatable(org, ncUid);
    const path = ncPath.startsWith('/') ? `/nc${ncPath}` : `/nc/${ncPath}`;
    const url = `${callbackUrl.replace(/\/+$/, '')}${path}`;
    // The callback URL is stored from the connector's bootstrap headers, so
    // it passes the Nextcloud host gate at use time like every other target.
    const res = await nextcloudFetch(url, {
        headers: {
            // v2 (body-bound) signing via the shared signer. The connector
            // still accepts the pre-body-hash v1 form "for one release" —
            // this module was the last v1 signer, so removing v1 upstream is
            // now a no-op instead of silently breaking user/group sync.
            ...signedConnectorHeaders({ tenantKey, method: 'GET', path, ncUid: allowedUid, body: null }),
            'Accept': 'application/json',
        },
        signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
        // `status` travels structurally so callers can classify the failure
        // without parsing the message.
        throw Object.assign(new Error(`NC proxy ${path} HTTP ${res.status}`), { status: res.status });
    }
    return /** @type {Promise<{ ocs?: { data?: { groups?: string[], [key: string]: unknown } } }>} */ (res.json());
}

/**
 * Impersonation allow-list for service-level NC reads: the org's stored NC
 * admin (group/user enumeration) or the uid currently being mirrored.
 * `''` is the anonymous/public context and always allowed.
 * @param {NcOrg} org
 * @param {string} ncUid
 */
function _assertImpersonatable(org, ncUid) {
    const uid = String(ncUid || '');
    if (!uid) return '';
    const admin = String(org?.nc_admin_uid || org?.ncAdminUid || '');
    if (admin && uid === admin) return uid;
    if (_syncingUids.has(_syncKey(org, uid))) return uid;
    throw new Error(`Refusing to impersonate NC uid "${uid}" — not the org admin or the uid being synced`);
}

// uids currently being mirrored, REFERENCE-COUNTED and keyed per org.
//
// A boolean "did I add it?" flag was wrong on both axes. Counting: two syncs
// of the same uid overlap in normal operation (the 6-hourly backstop while a
// webhook-driven sync runs, or a manual "Sync now"), and the second saw the
// entry already present, added nothing, and then had its permission deleted
// out from under it when the FIRST finished — its next OCS read threw inside
// the try/catch that swallows transient failures, so it silently completed
// with no groups and no status change. Keying: the entry said "this uid may
// be impersonated" without saying for which organisation, so one tenant's
// in-flight sync briefly widened what another tenant's could ask for.
const _syncingUids = new Map(); // `${orgId}|${uid}` -> depth

/**
 * @param {NcOrg} org
 * @param {string} uid
 */
function _syncKey(org, uid) {
    return `${org?.id || ''}|${uid}`;
}

/**
 * @template T
 * @param {NcOrg} org
 * @param {string} ncUid
 * @param {() => Promise<T>} fn
 * @returns {Promise<T>}
 */
async function _withSyncingUid(org, ncUid, fn) {
    const uid = String(ncUid || '');
    if (!uid) return await fn();
    const key = _syncKey(org, uid);
    _syncingUids.set(key, (_syncingUids.get(key) || 0) + 1);
    try {
        return await fn();
    } finally {
        const left = (_syncingUids.get(key) || 1) - 1;
        if (left > 0) _syncingUids.set(key, left);
        else _syncingUids.delete(key);
    }
}

/**
 * @param {NcOrg} org
 * @param {string} ncUid
 */
async function fetchNcUser(org, ncUid) {
    const body = await ncProxyFetch(org, `/ocs/v2.php/cloud/users/${encodeURIComponent(ncUid)}?format=json`, ncUid);
    return /** @type {NcUserData | null} */ (body?.ocs?.data || null);
}

/**
 * @param {NcOrg} org
 * @param {string} ncUid
 */
async function fetchNcUserGroups(org, ncUid) {
    const body = await ncProxyFetch(org, `/ocs/v2.php/cloud/users/${encodeURIComponent(ncUid)}/groups?format=json`, ncUid);
    return body?.ocs?.data?.groups || [];
}

/**
 * A user that was created or changed in Nextcloud. Without `accountState` (a
 * user event) the account is read once as the stored admin; the full sync
 * passes what its own read of the disabled accounts said.
 * @param {NcOrg} org
 * @param {string} ncUid
 * @param {{ accountState?: AccountState }} [opts]
 */
async function applyUserCreated(org, ncUid, opts = {}) {
    return await _withSyncingUid(org, ncUid, async () => {
        // An event; the full sync (which passes accountState) has asked already.
        if (!opts.accountState && !(await syncModeChosen(org))) return SKIP_NOT_CHOSEN;
        const state = opts.accountState || await fetchAccountState(org, ncUid, ncProxyFetch);
        return state === 'disabled' ? _applyUserDisabled(org, ncUid) : _applyUserCreated(org, ncUid, state);
    });
}

/**
 * Disabled in Nextcloud: an active user is deactivated, nobody is created.
 * @param {NcOrg} org
 * @param {string} ncUid
 */
async function _applyUserDisabled(org, ncUid) {
    const user = await userStore.getUserByNcUid(org.id, ncUid);
    if (!user) return { action: 'skip', reason: 'nc_disabled' };
    if (!isActiveStatus(user.status)) return { action: 'noop' };
    await userStore.updateUser(user.id, { status: 'inactive' });
    log.info(`[ncSync] Deactivated user ${user.id}: the account is disabled in Nextcloud`);
    return { action: 'deactivate', userId: user.id, reason: 'nc_disabled' };
}

/**
 * @param {NcOrg} org
 * @param {string} ncUid
 * @param {AccountState} state
 */
async function _applyUserCreated(org, ncUid, state) {
    const existing = await userStore.getUserByNcUid(org.id, ncUid);
    if (existing) {
        /** @type {{ email?: string, displayName?: string, groups?: string[], status?: string }} */
        const updates = {};
        // Refresh metadata from NC on every sync so admin-side changes (rename,
        // email, group membership) propagate without manual user-edit. Each
        // fetch is wrapped so a transient OCS failure doesn't drop the rest.
        try {
            const ncUser = await fetchNcUser(org, ncUid);
            if (ncUser) {
                if (ncUser.email && ncUser.email !== existing.email) updates.email = ncUser.email;
                const ncDisplay = ncUser.displayname || ncUser.displayName;
                if (ncDisplay && ncDisplay !== existing.displayName) updates.displayName = ncDisplay;
            }
        } catch (err) { fallback('services/ncUserGroupSync:_applyUserCreated', err); /* leave identity untouched on transient errors */ }
        // Groups must be resolved BEFORE the reactivation decision below.
        let ncGroups = null;
        try {
            ncGroups = await fetchNcUserGroups(org, ncUid);
            const expected = groupsAfterSync(org, existing.groups, ncGroups);
            if (!sameGroups(existing.groups, expected)) updates.groups = expected;
        } catch (err) { fallback('services/ncUserGroupSync:_applyUserCreated#2', err); /* leave groups untouched on transient errors */ }
        // Reactivate only when the sync mode still admits this user, decided
        // on groups that were read: a null ncGroups (the read failed) keeps
        // the user as they are, and only an account Nextcloud reports as
        // enabled comes back.
        if (existing.status === 'inactive'
            && state === 'enabled'
            && ncGroups !== null
            && shouldMirrorUser(org, ncGroups)) {
            updates.status = 'active';
        }
        if (Object.keys(updates).length > 0) await writeUser(existing.id, updates);
        return { action: 'update', userId: existing.id, changed: Object.keys(updates) };
    }
    let ncUser, ncGroups;
    try {
        ncUser = await fetchNcUser(org, ncUid);
        ncGroups = await fetchNcUserGroups(org, ncUid);
    } catch (e) {
        log.warn(`[ncSync] Could not fetch NC user ${ncUid} for org ${org.id}: ${e.message}`);
        return { action: 'error', error: e.message };
    }
    if (!ncUser?.email) {
        log.warn(`[ncSync] Skipping NC user ${ncUid} — no email`);
        // The same health row a sign-in without an address opens; once per user.
        if (firstSighting(`no_email|${org.id}|${ncUid}`)) {
            orgHealth.problem('auth.missing_email', { orgId: org.id, source: 'ncSync', meta: { sub: ncUid, reason: 'sync_no_email' } });
        }
        return { action: 'skip', reason: 'no_email' };
    }
    if (!shouldMirrorUser(org, ncGroups)) return { action: 'skip', reason: 'sync_mode_excludes' };
    if (skipsNewGuest(org, ncUser, ncGroups)) return { action: 'skip', reason: 'guest' };
    const status = (org.nc_new_user_default_status === 'pending') ? 'pending' : 'active';
    // The id of a new user row; the rule (and what the address is for) is in utils/ncUserId.mts.
    const resolved = await resolveNcUserId({ orgId: org.id, ncUid, email: ncUser.email }, { getUser: (id) => userStore.getUser(id) });
    if (resolved.state !== 'free') return { action: 'skip', reason: 'duplicate_id' };
    const userId = resolved.id;
    // Map NC group memberships to Bee Flow group ids — relies on mirrorGroups
    // having populated the groups table for this org. NC's `admin` group is
    // intentionally not mirrored, so it gets dropped here.
    const bfGroupIds = (ncGroups || []).filter(g => g !== 'admin').map(g => ncGroupToBfId(/** @type {string} */ (org.id), g)); // an organizations row has its id
    const r = await userStore.createUserWithSeatCheck({
        id: userId,
        username: ncUser.email,
        email: ncUser.email,
        displayName: ncUser.displayname || ncUid,
        role: 'user',
        orgRole: '',
        organizationId: org.id,
        ncUid,
        provider: 'nextcloud_connector',
        autoProvisioned: true,
        status,
        groups: bfGroupIds,
    }, { strict: false });
    if (!r.created) {
        if (r.reason === 'seat_cap') {
            log.warn(`[ncSync] seat.cap.skipped org=${org.id} nc_uid=${ncUid} current=${r.current} max=${r.max}`);
            return { action: 'skip', reason: 'seat_cap' };
        }
        log.warn(`[ncSync] createUser failed for ${ncUid}: ${r.reason}`);
        return { action: 'skip', reason: r.reason };
    }
    log.info(`[ncSync] Mirrored NC user ${ncUid} → ${userId} (status=${status}, groups=${bfGroupIds.length})`);
    return { action: 'create', userId, status, groups: bfGroupIds };
}

/**
 * @param {NcOrg} org
 * @param {string} ncUid
 */
async function applyUserDeleted(org, ncUid) {
    const user = await userStore.getUserByNcUid(org.id, ncUid);
    if (!user) return { action: 'noop' };
    // Soft-delete: set status=inactive so audit + history is preserved.
    // Hard-delete only on org-admin explicit purge (separate endpoint).
    await userStore.updateUser(user.id, { status: 'inactive' });
    log.info(`[ncSync] Soft-deleted user ${user.id} after NC delete of ${ncUid}`);
    return { action: 'deactivate', userId: user.id };
}

/**
 * The event names the group; the whole user is re-read, so it is not used.
 * @type {(org: NcOrg, ncUid: string, groupId?: string | null) => ReturnType<typeof _applyGroupMemberChange>}
 */
async function applyGroupMemberChange(org, ncUid /* , groupId */) {
    if (!(await syncModeChosen(org))) return SKIP_NOT_CHOSEN;
    return await _withSyncingUid(org, ncUid, () => _applyGroupMemberChange(org, ncUid));
}

/**
 * @param {NcOrg} org
 * @param {string} ncUid
 */
async function _applyGroupMemberChange(org, ncUid /* , groupId */) {
    // Re-evaluate membership: user may have entered/left a group that
    // changes their inclusion under selective_groups / excluded_groups.
    // Always also propagates the NC group set to the BF user.groups[] so
    // group-based access in Bee Flow tracks NC (groupsAfterSync: the groups
    // assigned in Bee Flow stay).
    const user = await userStore.getUserByNcUid(org.id, ncUid);
    let groups;
    try { groups = await fetchNcUserGroups(org, ncUid); } catch { return { action: 'noop' }; }
    const shouldExist = shouldMirrorUser(org, groups);
    if (shouldExist && !user) {
        return applyUserCreated(org, ncUid);
    }
    const expectedGroups = groupsAfterSync(org, groupsOf(user), groups);
    // Manual mode: a group event updates a linked user's groups, never the status.
    if (org.nc_sync_mode === 'manual') return user ? _writeGroups(user, expectedGroups) : { action: 'noop' };
    if (!shouldExist && user && user.status === 'active') {
        await writeUser(user.id, { status: 'inactive', groups: expectedGroups });
        return { action: 'deactivate', userId: user.id };
    }
    if (shouldExist && user && user.status === 'inactive') {
        // Only an account that Nextcloud reports as enabled comes back.
        if (await fetchAccountState(org, ncUid, ncProxyFetch) !== 'enabled') return { action: 'noop' };
        await writeUser(user.id, { status: 'active', groups: expectedGroups });
        return { action: 'reactivate', userId: user.id };
    }
    return shouldExist && user ? _writeGroups(user, expectedGroups) : { action: 'noop' };
}

/** @type {(user: { groups?: string[] } | null | undefined) => string[] | undefined} */
const groupsOf = (user) => user?.groups;

/** @type {(user: { id: string, groups?: string[] }, expectedGroups: string[]) => Promise<object>} Store the groups when they differ. */
async function _writeGroups(user, expectedGroups) {
    if (sameGroups(user.groups, expectedGroups)) return { action: 'noop' };
    await writeUser(user.id, { groups: expectedGroups });
    return { action: 'groups_updated', userId: user.id, groups: expectedGroups };
}
/** @type {(id: string, updates: { groups?: string[], [k: string]: unknown }) => Promise<void>} Write a user; new groups drop their cached permissions (auth/permissionsCache.js, a leaf). */
const writeUser = async (id, updates) => { await userStore.updateUser(id, updates); if (updates.groups) await require('../auth/permissionsCache').invalidatePermissionCache(id); };

/**
 * @param {string} orgId
 * @param {string} ncGroupName
 */
function ncGroupToBfId(orgId, ncGroupName) {
    return `nc_${orgId}_${String(ncGroupName).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
}

/** @type {(org: NcOrg, currentGroups: unknown, ncGroups: string[] | null | undefined) => string[]} See ncAccountState.groupsAfterSync. */
const groupsAfterSync = (org, currentGroups, ncGroups) => mergedGroups(/** @type {string} */ (org.id), currentGroups, ncGroups, ncGroupToBfId); // an organizations row has its id

/** @param {NcOrg} org */
async function mirrorGroups(org) {
    let ncGroupNames = [];
    try {
        ncGroupNames = await listNcGroups(org);
    } catch (e) {
        return { created: 0, errors: [{ error: e.message }] };
    }
    const existing = await userStore.getAllGroups();
    const existingByNcName = new Map();
    for (const g of existing) {
        if (g.organizationId === org.id && g.source === 'nextcloud') {
            existingByNcName.set(g.name, g);
        }
    }
    let created = 0;
    const errors = [];
    for (const name of ncGroupNames) {
        // Skip the NC `admin` group — it shouldn't gate Bee Flow capabilities.
        if (name === 'admin') continue;
        if (existingByNcName.has(name)) continue;
        try {
            await userStore.createGroup({
                id: ncGroupToBfId(/** @type {string} */ (org.id), name), // an organizations row has its id
                name,
                organizationId: org.id,
                source: 'nextcloud',
                lastSyncedAt: new Date().toISOString(),
            });
            created++;
        } catch (e) { errors.push({ name, error: e.message }); }
    }
    return { created, total: ncGroupNames.length, errors };
}

// Periodic backstop: list all NC users + groups, diff against Bee Flow
// users.nc_uid, apply create/deactivate. Idempotent, safe to run on cron.
//
// Also the manual "Sync now" (routes/admin/ncSync.js). Neither path is gated
// here: the 24-hour backoff after a failure belongs to the backstop alone, so
// an admin who just fixed the connector can always retry at once. Both paths
// record the outcome on the org's health, though — a failure opens
// NC_SYNC_FAILED (which is what the backstop backs off on) and a success
// resolves it.
/** @param {NcOrg} org */
async function runFullSync(org) {
    if (!org?.id) return { error: 'no_org' };
    const hold = await fullSyncHold(org);
    if (hold) return { skipped: hold };
    /** @type {{ created: number, deactivated: number, reactivated: number, groupsCreated: number, errors: Array<Record<string, string>> }} */
    const result = { created: 0, deactivated: 0, reactivated: 0, groupsCreated: 0, errors: [] };

    // 1. Mirror groups first so user-membership sync below can resolve names.
    const groupResult = await mirrorGroups(org);
    result.groupsCreated = groupResult.created;
    if (groupResult.errors?.length) result.errors.push(...groupResult.errors);

    let ncUsers = [];
    try {
        // AppAPI's own users-list endpoint accepts service-level shared-secret
        // auth (empty userId), unlike the standard /cloud/users which needs an
        // admin uid. Returns a flat array of NC uids.
        const body = await ncProxyFetch(org, '/ocs/v2.php/apps/app_api/api/v1/users?format=json');
        ncUsers = Array.isArray(body?.ocs?.data) ? body.ocs.data : [];
    } catch (e) {
        // Returns before ncLastSyncAt is written, so without the health row
        // the backstop would retry (and log) this org on every tick.
        const { code, meta } = classifySyncFailure(e);
        await orgHealth.problem(code, { orgId: org.id, meta, source: 'ncSync' });
        return { error: e.message };
    }

    // Disabled accounts count as gone. null = Nextcloud could not say: then
    // nobody is deactivated for being disabled and nobody is activated again.
    const disabled = await fetchDisabledUids(org, ncProxyFetch);
    if (!disabled) result.errors.push({ stage: 'disabled_accounts', error: 'lookup_failed' });
    const accountState = disabled ? 'enabled' : 'unknown';

    for (const ncUid of ncUsers) {
        if (disabled?.has(ncUid)) continue;
        try {
            const r = await applyUserCreated(org, ncUid, { accountState });
            if (r.action === 'create') result.created++;
            if ('changed' in r && r.changed?.includes('status')) result.reactivated++;
        } catch (e) { result.errors.push({ ncUid, error: e.message }); }
    }

    // Deactivate Bee Flow users whose NC counterpart no longer exists or is
    // disabled (an account that is not active keeps the status it has).
    const ncSet = new Set(ncUsers);
    const bfUsers = await userStore.getAllUsers();
    for (const u of bfUsers) {
        if (u.organizationId !== org.id) continue;
        if (!u.nc_uid || u.provider !== 'nextcloud_connector') continue;
        if (u.status === 'inactive') continue;
        if (!ncSet.has(u.nc_uid) || (disabled?.has(u.nc_uid) && isActiveStatus(u.status))) {
            try { await userStore.updateUser(u.id, { status: 'inactive' }); result.deactivated++; }
            catch (e) { result.errors.push({ userId: u.id, error: e.message }); }
        }
    }

    await userStore.updateOrganization(org.id, { ncLastSyncAt: new Date().toISOString() });
    await orgHealth.resolve(org.id, [NC_SYNC_FAILED, APP_REMOVED, KEY_DIVERGENCE, ...(disabled ? [ADMIN_RIGHTS_MISSING] : [])]); // disabled accounts read = the stored admin has administrator rights
    log.info(`[ncSync] Full sync for org ${org.id}: created=${result.created} deactivated=${result.deactivated} reactivated=${result.reactivated} errors=${result.errors.length}`);
    return result;
}

/** @param {NcOrg} org */
async function listNcGroups(org) {
    // /cloud/groups requires NC admin context; impersonate the org's stored
    // nc_admin_uid (captured during bootstrap) so the call resolves.
    const adminUid = org?.nc_admin_uid || '';
    const body = await ncProxyFetch(org, '/ocs/v2.php/cloud/groups?format=json', adminUid);
    return body?.ocs?.data?.groups || [];
}

module.exports = {
    applyUserCreated,
    applyUserDeleted,
    applyGroupMemberChange,
    runFullSync,
    listNcGroups,
    ncProxyFetch,
    summarizeSyncError,
    NC_SYNC_FAILED,
    APP_REMOVED,
    KEY_DIVERGENCE,
    _assertImpersonatable, // exported for tests — the impersonation allow-list
};
