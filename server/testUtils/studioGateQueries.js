// @typecheck strict
/**
 * The Studio routes' build gate (routes/studioApps/access.js: requireManageApps, gateBuilder)
 * asks the builders list whether the caller builds the app named in the path, BEFORE the body is
 * read, so a builder on an owner's route hears owner_only before any word about the body. That
 * lookup is the gate, not a refused request reaching a store: the validation tests of those
 * routes leave it out with `storeQueries`.
 *
 * The lookup is also the first use of the Studio store, whose lazy init (its schema and the
 * one-time backfills beside it) would otherwise be recorded in whichever test runs first.
 * `warmStudioStore` starts that init inside routeUnderTest's load, so the settle before the tests
 * absorbs it.
 *
 *   const { db, api } = h.routeUnderTest(test, '/api/studio-apps', warmStudioStore(() => require('./studioApps')));
 *   assert.deepStrictEqual(storeQueries(db), []);
 */

'use strict';

// Whether the caller builds the app, and (for one who does not) whether they were taken off it.
const GATE_LOOKUPS = new Set([
    'SELECT 1 AS one FROM studio_app_builders WHERE app_id = $1 AND user_id = $2 AND removed_at IS NULL',
    'SELECT 1 AS one FROM studio_app_builders WHERE app_id = $1 AND user_id = $2 AND removed_at IS NOT NULL',
]);

/**
 * The recorded queries without the build gate's builders lookups.
 * @param {{ queries: string[] }} db  testUtils/routeHarness recordDb()
 * @returns {string[]}
 */
function storeQueries(db) {
    return db.queries.filter((q) => !GATE_LOOKUPS.has(q.trim()));
}

/**
 * Wrap a routeUnderTest `load`: start the Studio store's init (on the recording database the
 * harness installed just before), then load the router.
 * @template T
 * @param {() => T} load
 * @returns {() => T}
 */
function warmStudioStore(load) {
    return () => {
        void require('../stores/studioAppStore').ready;
        return load();
    };
}

module.exports = { storeQueries, warmStudioStore };
