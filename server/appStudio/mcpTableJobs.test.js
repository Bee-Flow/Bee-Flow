'use strict';

/**
 * app_list_table_jobs (mcpTableJobs.mts): the derive jobs of an app's tables for its editors,
 * with the table names and the tables marked as behind; "not found" for anyone else; arguments checked.
 *
 * Run: cd server && node --test appStudio/mcpTableJobs.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { listTableJobs } = require('./mcpTableJobs.mts');

const APP = { id: 'app_1', userId: 'owner' };

function deps(seen = {}) {
    return {
        getApp: async (id) => (id === APP.id ? APP : null),
        canWrite: (_app, userId) => userId === 'owner' || userId === 'editor',
        store: () => ({
            recentJobs: async (appId, o) => {
                Object.assign(seen, { appId, ...o });
                return [{
                    tableId: 'tbl_parts', kind: 'derive', jobId: '7', status: 'failed', rows: 1200, done: 300, changed: 80, errors: 2,
                    startedAt: '2026-12-09T10:00:00.000Z', endedAt: '2026-12-09T10:00:04.000Z', error: 'A rule could not run.',
                }];
            },
            staleMarksOf: async () => [{ appId: 'app_1', tableId: 'tbl_parts', reason: 'no_sandbox', markedAt: '2026-12-09T09:00:00.000Z' }],
        }),
        tableNames: async () => new Map([['tbl_parts', 'Parts']]),
    };
}

test('an editor reads the jobs per table with their counts, error and duration, and the tables that are behind', async () => {
    const seen = {};
    const out = await listTableJobs({ appId: 'app_1', tableId: 'tbl_parts', perTable: 5 }, 'editor', deps(seen));
    assert.deepEqual(seen, { appId: 'app_1', tableId: 'tbl_parts', kind: null, perTable: 5 });
    assert.deepEqual(out.jobs, [{
        tableId: 'tbl_parts', table: 'Parts', kind: 'derive', jobId: '7', status: 'failed', startedAt: '2026-12-09T10:00:00.000Z',
        endedAt: '2026-12-09T10:00:04.000Z', durationMs: 4000, rows: 1200, done: 300, changed: 80, errors: 2, error: 'A rule could not run.',
    }]);
    assert.deepEqual(out.behind, [{ tableId: 'tbl_parts', table: 'Parts', reason: 'no_sandbox', markedAt: '2026-12-09T09:00:00.000Z' }]);
});

test('the load runs beside the jobs say what went wrong as the sentence the owner reads, not only the code', async () => {
    const d = { ...deps(), dataRuns: async () => [{ jobId: '9', status: 'failed', errorCode: 'connector_failed', error: 'connector fetch failed (401)' }, { jobId: '8', status: 'done', errorCode: null, error: null }] };
    const out = await listTableJobs({ appId: 'app_1' }, 'owner', d);
    assert.match(out.runs[0].problem, /refused access/);
    assert.equal(out.runs[0].errorCode, 'connector_failed', 'the code stays beside it');
    assert.equal('problem' in out.runs[1], false, 'a run that went well has none');
});

test('anyone who cannot edit the app gets "not found"; bad arguments are refused before a read', async () => {
    assert.match((await listTableJobs({ appId: 'app_1' }, 'stranger', deps())).error, /not found/);
    assert.match((await listTableJobs({ appId: 'app_other' }, 'owner', deps())).error, /not found/);
    assert.match((await listTableJobs({}, 'owner', deps())).error, /needs an appId/);
    assert.match((await listTableJobs({ appId: 'app_1', tableId: 'a b' }, 'owner', deps())).error, /tableId/);
    assert.match((await listTableJobs({ appId: 'app_1', kind: 'other' }, 'owner', deps())).error, /kind/);
    assert.match((await listTableJobs({ appId: 'app_1', perTable: 99 }, 'owner', deps())).error, /perTable/);
});
