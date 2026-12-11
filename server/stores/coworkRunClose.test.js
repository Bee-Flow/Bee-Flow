// @typecheck
/**
 * The order of the statements that close a Cowork run (./coworkRunClose.mts). The item's status says whether another
 * run of it is open, so it must be read once the item's lock is held: the lock is taken in a statement of its own,
 * before the update that reads the runs (inside that update, a wait for the lock leaves its read of the runs as it was
 * before the wait). Runs first, item second. The race itself needs two sessions on a real Postgres:
 * ./coworkStore.test.js (`npm run test:postgres`).
 *
 * Run: cd server && node --test stores/coworkRunClose.test.js
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeRunClose } = require('./coworkRunClose.mts');
// The sealing of what a run says has its own test (./cowork/coworkSeal.pg.test.js): here only the order counts.
require('./cowork/coworkSeal.mts').__keepCoworkInClearForTests();

/** A database that answers `open` to the open-row read and records every statement, in order. @param {boolean} open */
function recordingDb(open) {
    const sql = /** @type {string[]} */ ([]);
    const client = {
        query: async (/** @type {string} */ text) => {
            sql.push(text.replace(/\s+/g, ' ').trim());
            return { rows: open && /FROM cowork_runs/.test(text) && /FOR UPDATE/.test(text) ? [{ id: 'run-1' }] : [] };
        },
    };
    const db = {
        withTransaction: async (/** @type {(c: typeof client) => Promise<any>} */ fn) => fn(client),
        // The item's owner, and (outside the transaction) the newest open row of a close that names none.
        getOne: async (/** @type {string} */ text) => (/FROM cowork_schedules/.test(text) ? { user_id: 'u1' } : open ? { id: 'run-1' } : null),
    };
    return { sql, db: /** @type {any} */ (db) };
}

const kind = (/** @type {string} */ s) => {
    if (/^SELECT .* FROM cowork_runs .*FOR UPDATE$/.test(s)) return 'lock run';
    if (/^UPDATE cowork_runs /.test(s)) return 'close run';
    if (/^SELECT .* FROM cowork_schedules .*FOR UPDATE$/.test(s)) return 'lock item';
    if (/^UPDATE cowork_schedules /.test(s)) return 'item end';
    return s;
};

test('the run is closed, then the item is locked in a statement of its own, then its status is written', async () => {
    const { sql, db } = recordingDb(true);
    const ok = await makeRunClose({ db }).closeRun('s1', { lastStatus: 'success', lastResult: 'done' }, { status: 'success', runId: 'run-1' });
    assert.equal(ok, true);
    assert.deepEqual(sql.map(kind), ['lock run', 'close run', 'lock item', 'item end']);
});

test('without a row of its own the item still gets its lock before its status', async () => {
    const { sql, db } = recordingDb(false);
    await makeRunClose({ db }).closeRun('s1', { lastStatus: 'error', lastResult: 'failed' }, { status: 'error' });
    assert.deepEqual(sql.map(kind), ['lock item', 'item end'], 'no open row was found before the seal: none is locked');
});

test('a run whose row was closed before writes nothing about the item', async () => {
    const { sql, db } = recordingDb(false);
    assert.equal(await makeRunClose({ db }).closeRun('s1', { lastStatus: 'success', lastResult: 'done' }, { status: 'success', runId: 'run-1' }), false);
    assert.deepEqual(sql.map(kind), ['lock run']);
});
