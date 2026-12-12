// @typecheck strict
/**
 * A real Postgres (PGlite behind db.js's pool, ./pglitePool.js) and saveDataModel over that pool's
 * client with a no-op migration: for the store tests of what a save reads and decides before the
 * per-app engine runs, which is not under test there. `init` makes the schemas of the app and
 * data stores; call it in the file's `before`. `over` replaces collaborators of the save (a
 * migration that records where it ran, the paired transaction of a separate app database).
 */

'use strict';

/** @param {Record<string, unknown>} [over] */
function pgliteDataModelSaver(over = {}) {
    const pool = require('./pglitePool').usePglitePool();
    const db = require('../db');
    const store = require('../stores/studioAppDataStore');
    const { saveDataModel } = require('../stores/studioAppData/dataModel').makeDataModelSaver({
        getClient: () => db.getClient(),
        ready: () => store.initDB(),
        applyMigration: async () => ({ applied: 0, skipped: [], probed: [] }),
        isPg: () => false,
        recountRows: async () => {},
        ...over,
    });
    const init = async () => {
        await require('../stores/studioAppStore').initDB();
        await store.initDB();
    };
    return { pg: pool.pg, close: pool.close, saveDataModel, init };
}

module.exports = { pgliteDataModelSaver };
