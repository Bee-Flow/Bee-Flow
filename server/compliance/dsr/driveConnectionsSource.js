// @typecheck strict
/**
 * DSR discovery, source 9: the folders the subject connected from their own Nextcloud or OneDrive to Documents in
 * THIS organisation (stores/driveConnections.mts), as a count by user id. A connection holds where a folder is and
 * the person's label for it, never a file; the person sees their own list under GET /api/drive-connections.
 */

'use strict';

const { fallback } = require('../../utils/bestEffort');

/**
 * @param {string} orgId
 * @param {string | null | undefined} userId
 * @param {{ driveConnectionStore?: { countForUser?: (orgId: string, userId: string) => Promise<number> } | null }} deps
 * @returns {Promise<{ kind: string, label_key: string, href: string | null, count: number | null }>}
 */
async function scanDriveConnections(orgId, userId, deps) {
    const source = { kind: 'drive_connections', label_key: 'compliance.dsr_discovery_drive_connections', href: null };
    if (!userId) return { ...source, count: 0 };
    const store = deps.driveConnectionStore;
    if (!store?.countForUser) return { ...source, count: null };
    try {
        return { ...source, count: Number(await store.countForUser(orgId, userId)) || 0 };
    } catch (e) { return fallback('compliance/dsr/driveConnectionsSource', e, { ...source, count: null }); }
}

/** The store as discovery reads it, on the server's pool (null when it cannot be loaded). */
function realDriveConnectionStore() {
    try {
        return /** @type {{ driveConnectionStore: () => { countForUser: (orgId: string, userId: string) => Promise<number> } }} */ (require('../../stores/driveConnections.mts')).driveConnectionStore();
    } catch { return null; }
}

module.exports = { scanDriveConnections, realDriveConnectionStore };
