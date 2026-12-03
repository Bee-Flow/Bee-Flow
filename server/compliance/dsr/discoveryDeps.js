// @typecheck strict
/**
 * The stores a DSR discovery scan (./discovery.js) reads. Injected deps win; only the missing ones are required, so a
 * test that injects them never touches a real store. A store that cannot be loaded reads as null (its source then
 * reports an unknown count, never zero).
 */

'use strict';

const { realDriveConnectionStore } = require('./driveConnectionsSource');

const DEP_PATHS = Object.freeze({
    db: '../../db',
    userStore: '../../stores/userStore',
    memoryStore: '../../stores/memoryStore',
    kbQueryLogStore: '../../stores/kb/queryLog/index.mts',
    projectChatStore: '../../stores/projectChatStore',
    datatableStore: '../../stores/datatableStore',
    datatableDbStore: '../../stores/datatableDbStore',
});

/**
 * @param {string} path
 */
function lazy(path) {
    try { return require(path); } catch { return null; }
}

/**
 * @param {Record<string, unknown> | null | undefined} deps  what the caller injected (null in production)
 * @returns {Record<string, unknown>}
 */
function resolveDiscoveryDeps(deps) {
    /** @type {Record<string, unknown>} */
    const d = {};
    for (const [k, p] of Object.entries(DEP_PATHS)) {
        d[k] = deps && k in deps ? deps[k] : lazy(p);
    }
    // The connected-folders store is only reached when injected, or in production (no deps at all): a test that
    // injects the other stores never loads it.
    d.driveConnectionStore = deps && 'driveConnectionStore' in deps ? deps.driveConnectionStore : (deps ? null : realDriveConnectionStore());
    return d;
}

module.exports = { resolveDiscoveryDeps, DEP_PATHS };
