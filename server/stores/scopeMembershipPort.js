// @typecheck strict
// The one outward edge of the project and Studio app stores to the scope keys (security/scopeMembership.mts), behind
// a port. boot/lateBoundPorts.js installs the real functions; the stores only call them. They must not require the
// scope keys themselves: those reach the user store, which reaches the project store back through erasure, and every
// module on the way would join that import cycle (scripts/scc-ratchet.mjs).

const log = require('../telemetry/log');

/** @typedef {{ added: number, pending: number, removed: number, failed: number }} SyncResult */
/** @typedef {{ type: 'p' | 'a', id: string, orgId: string | null, ownerId: string }} NewScope */
/**
 * @typedef {{
 *   createScopeFor: (scope: NewScope) => Promise<unknown>,
 *   syncProjectScope: (projectId: string) => Promise<SyncResult | null>,
 *   syncAppScope: (appId: string) => Promise<SyncResult | null>,
 * }} ScopeMembership
 */

let warned = false;
const notInstalled = async () => {
    // Not silent: without it a new member gets no key and a removed one keeps theirs until the next boot migration.
    if (!warned) { warned = true; log.warn('[scopeMembership] not installed: require boot/lateBoundPorts in this entry point; scope key grants not brought in step'); }
    return null;
};

/** @type {ScopeMembership} */
let impl = { createScopeFor: notInstalled, syncProjectScope: notInstalled, syncAppScope: notInstalled };

/** @param {ScopeMembership} next */
function setScopeMembership(next) { impl = next; }

module.exports = {
    setScopeMembership,
    /** @param {NewScope} scope */
    createScopeFor: (scope) => impl.createScopeFor(scope),
    /** @param {string} projectId */
    syncProjectScope: (projectId) => impl.syncProjectScope(projectId),
    /** @param {string} appId */
    syncAppScope: (appId) => impl.syncAppScope(appId),
};
