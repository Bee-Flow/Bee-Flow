#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: every project gets a stored key (2026-12).
 *
 * A project's content (team chats, shared conversations, comments, co-edited documents, the project's memory) is
 * sealed under a key derived from its organisation's root key. From this version a project's key is a stored one
 * (security/scopeKeys.mts). So that nothing has to be converted, the key in use today becomes the stored key,
 * version 1 (`p:<projectId>:1`), wrapped under the same root key: what is sealed stays readable as it is.
 *
 * Only projects of an organisation that already has a root key are touched: an organisation without one has sealed
 * nothing, and its projects get their key the first time one is asked for. Set-if-absent per project, so a rerun
 * and a second replica add nothing. A project whose key could not be stored makes this entry fail, which makes the
 * ladder run it again at the next start; the projects that did succeed keep their key.
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/project-scope-keys-2026-12.js
 */

/**
 * @param {{ scopeKeys?: Pick<import('../security/scopeKeys.mts').ScopeKeys, 'migrateDerivedProjectKeys'> }} [deps]
 * @returns {Promise<{ stored: number, failed: number }>}
 */
async function up({ scopeKeys = require('../security/scopeKeys.mts').scopeKeys() } = {}) {
    const out = await scopeKeys.migrateDerivedProjectKeys();
    if (out.failed > 0) {
        throw new Error(`${out.failed} project key(s) could not be stored (${out.stored} stored); this runs again at the next start`);
    }
    return out;
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[project-scope-keys-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
