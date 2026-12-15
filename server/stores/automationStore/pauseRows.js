// @typecheck strict
/**
 * pauseRows.js: the rows a person touches when they end a run's pause (the
 * paused step row, the journey's visitor session), as the automationStore
 * facade exposes them. The SQL lives in pauseRowStore.mts; this file only
 * gives it the pool.
 */

const { initDB, pool, withTransaction } = require('./core');
const { rowToRun } = require('./rowMappers');
// Node strips the types of a .mts file on load, and require() takes an ES module.
const { makePauseRowStore } = require('./pauseRowStore.mts');

const store = makePauseRowStore({ query: (sql, params) => pool.query(sql, params) }, { ready: initDB });

/** @param {string} runId @param {string|null} stepId @param {string} summary */
async function cancelFormWait(runId, stepId, summary) {
    await initDB();
    return withTransaction(async client => {
        const tx = makePauseRowStore(client);
        return rowToRun(await tx.cancelWait(runId, stepId, 'awaiting_form', summary));
    });
}

module.exports = {
    cancelFormWait,
    closeAwaitingStepRow: store.closeAwaitingStepRow,
    getFormSessionsForJourney: store.getFormSessionsForJourney,
    endFormSessionForRun: store.endFormSessionForRun,
};
