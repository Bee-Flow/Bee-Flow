// @typecheck strict
'use strict';

const assert = require('node:assert/strict');

/** @typedef {{app_id: string, test_id: string, status: string, run_id: string | null}} Outcome */
/** @typedef {Outcome & {round_id: string}} Row */
/** @typedef {{history: Row[]}} Snapshot */

// A test round writes exactly one result per selected test. Count all apps, including any
// unexpected writes under another app id. The escape matrices run below the 50-round limit.
/** @param {{run(sql: string): Promise<{rows: Row[]}>}} db */
async function historyRows(db) {
    const { rows } = await db.run('SELECT app_id, test_id, status, run_id, round_id FROM studio_app_test_runs');
    return rows;
}

/**
 * @param {Snapshot} before
 * @param {Snapshot} after
 * @param {string} appId
 * @param {Array<Pick<import('../appStudio/appTests/testTypes.mts').TestReport, 'id' | 'status' | 'runId'>>} tests
 */
function checkHistory(before, after, appId, tests) {
    const known = new Set(before.history.map(r => r.round_id));
    /** @param {Outcome} row */
    const key = row => JSON.stringify([row.app_id, row.test_id, row.status, row.run_id]);
    const old = after.history.filter(r => known.has(r.round_id));
    const added = after.history.filter(r => !known.has(r.round_id));
    /** @param {Row} row */
    const prior = row => JSON.stringify([row.round_id, key(row)]);
    assert.deepEqual(old.map(prior).sort(), before.history.map(prior).sort(), 'older runs are untouched');
    const expected = tests.map(t => key({ app_id: appId, test_id: t.id, status: t.status, run_id: t.runId ?? null }));
    assert.deepEqual(added.map(key).sort(), expected.sort(), 'history gains only the results returned for this app');
}

module.exports = { historyRows, checkHistory };
