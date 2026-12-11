#!/usr/bin/env node
// @typecheck strict
/**
 * Data migration: the people already on a project or an app get its key (2026-12).
 *
 * From this version who holds a project's or a Studio app's key follows who is on it
 * (security/scopeMembership.mts): sharing, unsharing and app membership changes give and take grants. The members of
 * before that get theirs here: every project (owner, user shares, group shares) and every app (owner, members) is
 * brought in step once, without a session, so a grant is opened through the scope's escrow:
 *
 *   - escrow on (every tier but zero-knowledge, and every project or app that existed before this version):
 *     a member with a key pair gets an active grant, a member without one a pending grant, which their next sign-in
 *     fulfils (completePendingGrants);
 *   - a zero-knowledge scope whose escrow its owner switched off already holds the grants given as it changed.
 *
 * Batched by id (keyset), so a large installation never loads every project at once. Set-if-absent and idempotent: a
 * rerun and a second replica add nothing. A scope that could not be brought in step makes this entry fail, which makes
 * the ladder run it again at the next start; the others keep what they got. On a fresh install (no such tables yet)
 * it has nothing to do.
 *
 * Auto-runs from server boot. Manual usage:
 *   node server/migrations/scope-member-grants-2026-12.js
 */

const BATCH = 200;

/**
 * @typedef {{ added: number, pending: number, removed: number, failed: number }} SyncResult
 * @typedef {{
 *   getAll: (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>,
 *   getOne: (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null>,
 *   syncProject: (id: string) => Promise<SyncResult | null>,
 *   syncApp: (id: string) => Promise<SyncResult | null>,
 *   withoutSession: <T>(fn: () => T) => T,
 * }} Deps
 */

/** @returns {Deps} */
function defaultDeps() {
    const db = require('../db');
    const membership = require('../security/scopeMembership.mts');
    return {
        getAll: db.getAll,
        getOne: db.getOne,
        syncProject: membership.syncProjectScope,
        syncApp: membership.syncAppScope,
        withoutSession: require('../security/scopeSession.mts').runWithoutScopeSession,
    };
}

/**
 * Every id of `table` in id order, a batch at a time, through `sync`.
 * @param {Deps} deps @param {string} table @param {(id: string) => Promise<SyncResult | null>} sync
 */
async function syncAll(deps, table, sync) {
    const out = { scopes: 0, added: 0, pending: 0, failed: 0 };
    const present = await deps.getOne(`SELECT to_regclass($1) IS NOT NULL AS present`, [table]);
    if (present?.present !== true) return out;
    let after = '';
    for (;;) {
        const rows = await deps.getAll(`SELECT id FROM ${table} WHERE id > $1 ORDER BY id LIMIT ${BATCH}`, [after]);
        for (const { id } of rows) {
            const result = await deps.withoutSession(() => sync(String(id)));
            out.scopes += 1;
            if (!result) { out.failed += 1; continue; }
            out.added += result.added;
            out.pending += result.pending;
            out.failed += result.failed;
        }
        if (rows.length < BATCH) return out;
        after = String(rows[rows.length - 1]?.id);
    }
}

/**
 * @param {Partial<Deps>} [given] test seam
 * @returns {Promise<{ projects: Awaited<ReturnType<typeof syncAll>>, apps: Awaited<ReturnType<typeof syncAll>> }>}
 */
async function up(given = {}) {
    const deps = { ...defaultDeps(), ...given };
    const projects = await syncAll(deps, 'projects', deps.syncProject);
    const apps = await syncAll(deps, 'studio_apps', deps.syncApp);
    const failed = projects.failed + apps.failed;
    if (failed > 0) {
        throw new Error(`${failed} member grant(s) could not be given (${projects.scopes} projects, ${apps.scopes} apps); this runs again at the next start`);
    }
    return { projects, apps };
}

module.exports = { up };

if (require.main === module) {
    up().then((out) => {
        console.log('[scope-member-grants-2026-12]', JSON.stringify(out));
        process.exit(0);
    }).catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
